using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The native C# body for the request-named capability invocation mechanic. The
/// target is named by the carrier at the declared <c>capabilityIdPath</c>; the
/// target's request at the declared <c>requestPath</c> executes through the same
/// entry path a direct invocation uses: its declared input mapping, its
/// authority read, its compiled graph and its scheduled cells, under the
/// caller's pinned read session and governed effect seams. A carrier that owns
/// no such session keeps the declared-operations route. The returned value is
/// the declared invocation envelope: the named identity at the declared path,
/// the canonical kernel disposition, and the nested outcome at the declared
/// <c>resultPath</c>. No capability, scenario, contract or target is named
/// here; every choice is declared configuration.
/// </summary>
public static class RequestNamedCapabilityInvocationProvider
{
    private const string DatabaseAuthoritySource = "DATABASE";
    private const string RetainNestedExecution = "retain-nested-execution";
    private const string DispositionMember = "disposition";
    private const string TerminatedDisposition = "terminated";
    /// <summary>This kernel's language: a crossing to it executes in-process (R6).</summary>
    internal const string KernelLanguage = "csharp";

    public static GraphProvider CreateRequestNamedCapabilityInvocationProvider(CarrierContext carrier) =>
        async (input, context, cancellationToken) =>
        {
            var value = await InvokeAsync(
                DeclaredConfiguration(context.Configuration), input, carrier, cancellationToken, invokingCell: context)
                .ConfigureAwait(false);
            return new GraphProviderOutcome(value);
        };

    /// <summary>
    /// The direct entry, the same shape in every kernel: (configuration, input,
    /// context). A bound cell's configuration is unwrapped first, and the
    /// context's <c>invocationChain</c> joins the carrier's in the composition
    /// cycle refusal. Every declared refusal happens before any authority read,
    /// so none needs a carrier; executing the named target past them needs the
    /// carrier that binds the host.
    /// </summary>
    public static ValueTask<JsonNode?> InvokeRequestNamedCapability(
        JsonObject? configuration, JsonNode? input, JsonObject? context,
        CarrierContext? carrier = null, CancellationToken cancellationToken = default) =>
        InvokeAsync(DeclaredConfiguration(configuration), input, carrier, cancellationToken, context: context);

    /// <summary>
    /// The configured-target form (declared-read port rule D13): the binding's
    /// configuration carries the target capability's graph source as data, and
    /// the target runs with the input as its own through the declared graph
    /// runner every delivery runs through, read on the carrier's data access.
    /// Bound at the declared-read port, that data access is the delivery's
    /// without the port, so none of the target's own reads reach the port. A
    /// configuration that also carries the runner's graph source
    /// (runnerGraphSource) runs through that runner, which is never read, and
    /// reads no execution delivery: the configured form then makes no read of
    /// its own. The value is the target's scenario output.
    /// </summary>
    public static async ValueTask<JsonNode?> InvokeConfiguredCapability(
        JsonObject configuration, JsonNode? input, CarrierContext carrier, CancellationToken cancellationToken)
    {
        var configured = DeclaredConfiguration(configuration);
        if (configured["graphSource"] is not JsonObject declared)
            throw new InvalidOperationException("CONFIGURED_CAPABILITY_GRAPH_SOURCE_NOT_DECLARED");
        var runner = configured["runnerGraphSource"];
        if (runner is not null and not JsonObject)
            throw new InvalidOperationException("CONFIGURED_CAPABILITY_RUNNER_GRAPH_SOURCE_INVALID");
        if (runner is JsonObject carried)
        {
            DeclaredOperationCarrier.CarryAuthority(
                carrier, DeclaredOperationCarrier.DeclaredGraphRunner, (JsonObject)carried.DeepClone());
        }
        else
        {
            var delivery = await DeliveryRead.ReadExecutionDeliveryAsync(carrier.DataAccess, cancellationToken);
            carrier.DeliveryTarget ??= delivery["defaultTarget"]?.GetValue<string>();
        }
        var graphSource = (JsonObject)declared.DeepClone();
        graphSource["input"] = input?.DeepClone();
        var outcome = await DeclaredOperationCarrier.ExecuteDeclaredCapabilityAsync(
            DeclaredOperationCarrier.DeclaredGraphRunner, graphSource, carrier, cancellationToken: cancellationToken);
        return KernelEntry.ScenarioOutput(new JsonObject { ["result"] = outcome?.DeepClone() });
    }

    /// <summary>
    /// The nested session invocation seam: the live branch runs the named
    /// target through the same entry path a direct invocation uses. Tests bind
    /// this delegate to observe the host binding and child identity the nested
    /// call receives without a database session.
    /// </summary>
    internal delegate Task<JsonObject> SessionInvocation(
        JsonObject request,
        CarrierContext carrier,
        IReadOnlyList<string> invocationChain,
        DeclaredChangeExecution? executeDeclaredChange,
        string? rootExecutionId,
        CancellationToken cancellationToken);

    internal static ValueTask<JsonNode?> InvokeRequestNamedCapability(
        JsonObject configuration, JsonNode? input, JsonObject? context, CarrierContext carrier,
        CancellationToken cancellationToken, SessionInvocation sessionInvocation,
        GraphExecutionContext? invokingCell = null) =>
        InvokeAsync(configuration, input, carrier, cancellationToken, sessionInvocation, invokingCell);

    private static Task<JsonObject> InvokeSessionAsync(
        JsonObject request,
        CarrierContext carrier,
        IReadOnlyList<string> invocationChain,
        DeclaredChangeExecution? executeDeclaredChange,
        string? rootExecutionId,
        CancellationToken cancellationToken) =>
        InvocationBoot.InvokeDeclaredCapabilityInSessionAsync(
            request,
            carrier.ReadQuery!,
            carrier.SessionEvidence!,
            carrier.DataAccess,
            carrier.SdaRoot,
            new JsonObject { ["unit"] = "milliseconds", ["queries"] = new JsonObject() },
            cancellationToken: cancellationToken,
            credentialStoreRealizationId: carrier.CredentialStoreRealizationId,
            outputContext: new JsonObject { ["json"] = true },
            invocationChain: invocationChain,
            vaultLocatorBindings: carrier.VaultLocatorBindings,
            providerAuthorityPath: carrier.ProviderAuthorityPath,
            executeDeclaredChange: executeDeclaredChange,
            onObservation: carrier.OnObservation,
            onTestimony: carrier.OnTestimony,
            rootExecutionId: rootExecutionId);

    private static JsonObject DeclaredConfiguration(JsonObject? configuration) =>
        configuration?["binding"]?["configuration"] as JsonObject ?? configuration ?? new JsonObject();

    // The invocation chain a JSON context declares: its string members, in order.
    private static IEnumerable<string> DeclaredInvocationChain(JsonObject? context) =>
        (context?["invocationChain"] as JsonArray ?? [])
            .Select(item => item is JsonValue value && value.TryGetValue<string>(out var text) ? text : null)
            .OfType<string>();

    private static async ValueTask<JsonNode?> InvokeAsync(
        JsonObject configuration, JsonNode? input, CarrierContext? carrier, CancellationToken cancellationToken,
        SessionInvocation? sessionInvocation = null, GraphExecutionContext? invokingCell = null, JsonObject? context = null)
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
        if ((carrier?.InvocationChain ?? []).Concat(DeclaredInvocationChain(context)).Contains(capabilityId, StringComparer.Ordinal))
            throw new InvalidOperationException("ESTATE_COMPOSITION_CYCLE:" + capabilityId);
        if (carrier is null)
            throw new InvalidOperationException("REQUEST_NAMED_INVOCATION_CARRIER_REQUIRED");
        // An optional path the configuration does not declare names nothing; it
        // never reads the whole input.
        var namespaceId = OptionalPath(configuration, "namespacePath") is { } namespacePath
            ? ValueAt(input, namespacePath)?.GetValue<string>() : null;
        var scenarioId = OptionalPath(configuration, "scenarioPath") is { } scenarioPath
            ? ValueAt(input, scenarioPath)?.GetValue<string>() : null;
        // A declared crossing (resident delivery R6): the capability executes
        // through the host on a kernel of the declared language, never in-process,
        // and the answered delivery composes as an in-process nested delivery's.
        // The executing kernel's delivery is its own execution, so no nested
        // admission fact is emitted for it here.
        if (DeliveryScope.Current?.CrossingFor(capabilityId) is { } crossedLanguage && crossedLanguage != KernelLanguage)
        {
            var scope = DeliveryScope.Current!;
            var crossedRequest = new JsonObject { ["object"] = "capability", ["verb"] = "invoke", ["subject"] = capabilityId };
            if (ValueAt(input, requestPath) is { } crossedInput) crossedRequest["input"] = crossedInput.DeepClone();
            if (input is JsonObject crossedCarrier && crossedCarrier["inputType"] is JsonNode crossedInputType)
                crossedRequest["inputType"] = crossedInputType.DeepClone();
            if (namespaceId is not null) crossedRequest["namespace"] = namespaceId;
            if (scenarioId is not null) crossedRequest["scenario"] = scenarioId;
            crossedRequest["crossings"] = scope.Crossings!.DeepClone();
            if (carrier.DataAccess.AuthorityRevision is string revision) crossedRequest["authorityRevision"] = revision;
            if (carrier.TrustedContext is not null && carrier.TrustedDecision is not null)
                crossedRequest["trustedContext"] = TrustedInvocationAuthority.NarrowTrustedInvocation(
                    carrier.TrustedContext,
                    carrier.TrustedDecision,
                    TrustedInvocationAuthority.InvocationFraming(capabilityId, namespaceId, scenarioId, "invoke"),
                    TrustedInvocationAuthority.RequestDigest(crossedRequest));
            var crossedOutcome = await scope.Invoke(new JsonObject
            {
                ["language"] = crossedLanguage,
                ["envelope"] = new JsonObject { ["operation"] = "capability invoke", ["request"] = crossedRequest }
            }, cancellationToken).ConfigureAwait(false);
            return Composed(capabilityIdPath, capabilityId, resultPath, crossedOutcome);
        }
        // The admission observation: the child invocation identity is minted
        // from the invoking parent cell execution identity, and the parent
        // linkage rides the same event. The child boot then executes under this
        // root, so the child graph, its testimony and its provider shapes join
        // back to the parent cell on the same lane.
        string? nestedRootExecutionId = null;
        if (invokingCell is not null)
        {
            nestedRootExecutionId = "nested:" + invokingCell.CellExecutionId;
            var admission = new JsonObject
            {
                ["observationType"] = "nested-capability-invocation.v1",
                ["capabilityId"] = capabilityId,
                ["rootExecutionId"] = nestedRootExecutionId,
                ["parentRootExecutionId"] = invokingCell.RootExecutionId,
                ["invokingCellId"] = invokingCell.CellId,
                ["invokingCellExecutionId"] = invokingCell.CellExecutionId,
                ["observedAt"] = KernelObservation.Timestamp()
            };
            if (namespaceId is not null) admission["namespaceId"] = namespaceId;
            if (scenarioId is not null) admission["scenarioId"] = scenarioId;
            carrier.OnObservation?.Invoke(ExecutionFactEnvelope.Stamp(admission));
        }
        // The declared request is the target's own CLI input: the direct entry
        // path binds it through the target's declared input mapping and reads,
        // compiles and executes the target's graph, so every mechanic resolves
        // exactly as a direct invocation resolves it -- effect ports included.
        // The nested request adopts the same pinned read session, governed
        // effect seams and credential-store realization the carrier declares. A
        // carrier that declares no pinned session (a reader or fixture carrier)
        // keeps the declared-operations route.
        var suppliedRequest = ValueAt(input, requestPath);
        var nested = new CarrierContext
        {
            SdaRoot = carrier.SdaRoot,
            DataAccess = carrier.DataAccess,
            DeliveryTarget = carrier.DeliveryTarget,
            Host = carrier.Host,
            Mechanics = carrier.Mechanics,
            InvocationChain = [.. carrier.InvocationChain, capabilityId],
            OnObservation = carrier.OnObservation,
            OnTestimony = carrier.OnTestimony,
            RootExecutionId = nestedRootExecutionId
        };
        JsonNode? outcome;
        if (carrier.ReadQuery is not null && carrier.SessionEvidence is not null)
        {
            var request = new JsonObject { ["subject"] = capabilityId };
            if (suppliedRequest is not null) request["input"] = suppliedRequest.DeepClone();
            if (input is JsonObject carrierObject && carrierObject["inputType"] is JsonNode inputType)
                request["inputType"] = inputType.DeepClone();
            if (namespaceId is not null) request["namespace"] = namespaceId;
            if (scenarioId is not null) request["scenario"] = scenarioId;
            // A nested invocation under a verified trusted context inherits a
            // narrowed reference: the parent's scope reduced to this child's
            // exact framing and the parent's remaining budgets, never a
            // broadened or re-minted authority. The child boot re-verifies the
            // inherited context, so a child outside the parent scope is refused
            // here with the declared scope code.
            if (carrier.TrustedContext is not null && carrier.TrustedDecision is not null)
            {
                request["verb"] = "invoke";
                request["trustedContext"] = TrustedInvocationAuthority.NarrowTrustedInvocation(
                    carrier.TrustedContext,
                    carrier.TrustedDecision,
                    TrustedInvocationAuthority.InvocationFraming(capabilityId, namespaceId, scenarioId, "invoke"),
                    TrustedInvocationAuthority.RequestDigest(request));
            }
            var delivery = await (sessionInvocation ?? InvokeSessionAsync)(
                request,
                carrier,
                [.. carrier.InvocationChain, capabilityId],
                carrier.Host.ExecuteDeclaredChange,
                nestedRootExecutionId,
                cancellationToken).ConfigureAwait(false);
            outcome = delivery["outcome"] is JsonObject nestedOutcome
                ? KernelEntry.ScenarioOutput(nestedOutcome)
                : null;
        }
        else
        {
            var request = suppliedRequest ?? input;
            outcome = await DeclaredOperationCarrier.ExecuteDeclaredCapabilityAsync(
                capabilityId, request?.DeepClone(), nested,
                namespaceId: namespaceId, scenarioId: scenarioId, cancellationToken: cancellationToken).ConfigureAwait(false);
        }
        return Composed(capabilityIdPath, capabilityId, resultPath, outcome);
    }

    // The declared invocation envelope: the named identity at its declared path,
    // the canonical kernel disposition, and the nested outcome at resultPath.
    private static JsonObject Composed(string capabilityIdPath, string capabilityId, string resultPath, JsonNode? outcome)
    {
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
