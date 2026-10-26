using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Schema;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// Carrier-callable entry for sda-semantic-execution-graph-execution-port.v1.
/// The scheduler is a class bound to a loaded plan; this adapts the declared
/// graph plus the declared or carrier-resolved providers into that class, so
/// the estate carrier can invoke a capability's graph by function rather than
/// by materialized plan file. The carrier passes <c>configuration</c> through
/// untouched; provider types declared in <c>configuration.providers</c> are
/// resolved by reflection under <c>context.sdaRoot</c>.
/// </summary>
public static class SemanticExecutionGraphExecutionProvider
{
    // Contract admission is kernel-native: the scheduler enforces it through
    // `admitContract`, so the graph must not require a bindable provider for it.
    private const string NativeContractAdmissionId = "sda-schema-contract-admission.v1";

    public static ValueTask<JsonObject> ExecuteSemanticExecutionGraph(
        JsonObject configuration,
        JsonNode? input,
        JsonObject? context = null,
        CancellationToken cancellationToken = default,
        Action<JsonObject>? observationSink = null,
        Func<JsonObject, JsonNode?, string?>? resolveCredential = null) =>
        ExecuteSemanticExecutionGraph(
            configuration,
            input,
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal),
            projectBinding: null,
            // The run identity may be declared by the database Port configuration,
            // since the estate carrier supplies only `configuration`.
            rootExecutionId: context?["rootExecutionId"]?.GetValue<string>() ?? configuration["rootExecutionId"]?.GetValue<string>(),
            rootInput: context?["rootInput"],
            cancellationToken: cancellationToken,
            observationSink: observationSink,
            context: context,
            resolveCredential: resolveCredential);

    public static async ValueTask<JsonObject> ExecuteSemanticExecutionGraph(
        JsonObject configuration,
        JsonNode? input,
        IReadOnlyDictionary<string, GraphProvider> providers,
        GraphBindingProjector? projectBinding = null,
        string? rootExecutionId = null,
        JsonNode? rootInput = null,
        CancellationToken cancellationToken = default,
        Action<JsonObject>? observationSink = null,
        Func<DateTimeOffset>? wallClock = null,
        Func<long>? monotonicClock = null,
        Func<string, JsonNode?, CancellationToken, ValueTask<bool>>? admitContract = null,
        JsonObject? context = null,
        Func<JsonObject, JsonNode?, string?>? resolveCredential = null)
    {
        var plan = ResolvePlan(input, configuration);
        var caseInput = input is JsonObject carrier && carrier.ContainsKey("input") ? carrier["input"]
            : rootInput ?? input;
        var requiredProfiles = new HashSet<string>(StringComparer.Ordinal);
        if (plan["realizationOverlay"] is JsonObject overlay
            && overlay["providerBindings"] is JsonArray bindings)
        {
            foreach (var binding in bindings.OfType<JsonObject>())
            {
                if (binding["providerProfileId"]?.GetValue<string>() is { Length: > 0 } profileId)
                    requiredProfiles.Add(profileId);
            }
        }
        var merged = DeclaredProviderResolver.ResolveDeclaredProviders(
            configuration, context, providers, "csharp", resolveCredential, requiredProfiles);
        var resolvedProviders = ResolveNativeProviders(plan, merged);
        var catalogAdmission = admitContract is null ? ResolveContractAdmission(plan) : null;
        try
        {
            var scheduler = new SemanticExecutionGraphScheduler(
                plan,
                resolvedProviders,
                projectBinding,
                admitContract ?? (catalogAdmission is null ? null : catalogAdmission.AdmitsAsync),
                observationSink: observationSink,
                wallClock: wallClock,
                monotonicClock: monotonicClock);
            return await scheduler.ExecuteAsync(caseInput, rootExecutionId, cancellationToken);
        }
        finally
        {
            catalogAdmission?.Dispose();
        }
    }

    // A graph that declares the contract-admission mechanic resolves it to the
    // kernel-native provider; admission itself is enforced through admitContract.
    private static IReadOnlyDictionary<string, GraphProvider> ResolveNativeProviders(
        JsonObject plan, IReadOnlyDictionary<string, GraphProvider> providers)
    {
        var bindings = plan["realizationOverlay"]?["providerBindings"] as JsonArray;
        var nativeRequired = bindings?.Any(binding =>
            binding?["providerProfileId"]?.GetValue<string>() == NativeContractAdmissionId) == true;
        if (!nativeRequired || providers.ContainsKey(NativeContractAdmissionId)) return providers;
        return new Dictionary<string, GraphProvider>(providers, StringComparer.Ordinal)
        {
            [NativeContractAdmissionId] = SemanticExecutionGraphMechanicProvider.CreateMechanicProvider()
        };
    }

    // The scheduler enforces contract admission from the plan's catalog, so the
    // carrier supplies it the same way the consumer-plan host does.
    private static SemanticContractCatalogAdmission? ResolveContractAdmission(JsonObject plan)
    {
        if (plan["contractCatalog"] is not JsonObject catalog) return null;
        return catalog["contracts"] is JsonObject contracts && contracts.Count > 0
            ? new SemanticContractCatalogAdmission(catalog)
            : null;
    }

    // Resolve the plan from the carrier. When the overlay is absent it is built
    // from the declared `configuration.overlayBindings` rule; a missing overlay
    // digest is bound from the canonical graph bytes.
    private static JsonObject ResolvePlan(JsonNode? input, JsonObject configuration)
    {
        var carrier = input is JsonObject source && source["plan"] is JsonObject plan
            ? (JsonObject)plan.DeepClone() : input as JsonObject;
        var graph = carrier?["canonicalGraph"] as JsonObject ?? carrier?["graph"] as JsonObject
            ?? throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_INPUT_MISSING");
        var digest = carrier!["canonicalGraphDigest"]?.GetValue<string>() ?? GraphCanonical.CanonicalDigest(graph);
        var overlay = carrier["realizationOverlay"] as JsonObject;
        if (overlay is null)
        {
            if (configuration["overlayBindings"] is not JsonArray bindings)
                throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_OVERLAY_MISSING");
            // Contract admission is scheduler-native. Synthesize its binding so a
            // compiled graph that declares the mechanic does not fail for want of a
            // provider row.
            var rule = new JsonArray();
            var nativeDeclared = false;
            foreach (var node in bindings)
            {
                rule.Add(node?.DeepClone());
                if (node?["mechanicId"]?.GetValue<string>() == NativeContractAdmissionId) nativeDeclared = true;
            }
            if (!nativeDeclared)
                rule.Add(new JsonObject
                {
                    ["mechanicId"] = NativeContractAdmissionId,
                    ["providerProfileId"] = NativeContractAdmissionId,
                    ["providerProfileDigest"] = "sha256:" + new string('0', 64),
                    ["implementationRef"] = "kernel:native-contract-admission"
                });
            overlay = SemanticExecutionGraphOverlayProvider.BuildSemanticExecutionGraphOverlay(
                new JsonObject
                {
                    ["targetId"] = configuration["targetId"]?.DeepClone(),
                    ["overlayId"] = configuration["overlayId"]?.DeepClone(),
                    ["bindings"] = rule
                },
                new JsonObject { ["canonicalGraph"] = graph.DeepClone(), ["canonicalGraphDigest"] = digest });
        }
        if (overlay["canonicalGraphDigest"] is null) overlay["canonicalGraphDigest"] = digest;
        var graphV2 = graph["graphType"]?.GetValue<string>() == "sda-semantic-execution-graph.v2";
        var resolvedPlan = new JsonObject
        {
            ["executionEmbodimentPlanType"] = graphV2 ? "consumer-execution-embodiment-plan.v4" : "consumer-execution-embodiment-plan.v3",
            ["target"] = carrier["target"]?.GetValue<string>() ?? "node",
            ["canonicalGraph"] = graph.DeepClone(),
            ["canonicalGraphDigest"] = digest,
            ["realizationOverlay"] = overlay.DeepClone()
        };
        if (graphV2)
            foreach (var key in new[] { "dispatchAuthorities", "executionBudget", "readyArbitration", "requiredExecutionFeatures" })
                if ((graph[key] ?? carrier[key]) is JsonNode declared) resolvedPlan[key] = declared.DeepClone();
        if (carrier["contractCatalog"] is JsonObject catalog) resolvedPlan["contractCatalog"] = catalog.DeepClone();
        return resolvedPlan;
    }
}
