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
        Func<JsonObject, JsonNode?, string?>? resolveCredential = null,
        Action<Func<ValueTask>>? deliveryLifetime = null) =>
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
            resolveCredential: resolveCredential,
            deliveryLifetime: deliveryLifetime);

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
        Func<JsonObject, JsonNode?, string?>? resolveCredential = null,
        Action<Func<ValueTask>>? deliveryLifetime = null)
    {
        configuration = WithDeclaredProviders(configuration, context);
        var plan = ResolvePlan(input, configuration, context);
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
        // The delivery's lifetime reaches every provider the plan realizes
        // (declared-read port rule D18).
        var merged = DeclaredProviderResolver.ResolveDeclaredProviders(
            configuration, context, providers, "csharp", resolveCredential, requiredProfiles, deliveryLifetime);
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

    /// <summary>
    /// The plan entry: executes a materialized plan whose every bound provider
    /// profile is invoked through one host-supplied generic provider operation,
    /// <paramref name="invokeProvider"/>(providerProfileId, input, context), answering a
    /// provider result envelope ({outcomeValue, outcomeVariant?, disposition?})
    /// or a bare value. A refusal of the operation is the cell's failure, as any
    /// provider's is. The host may also bind edge projection,
    /// <paramref name="projectBinding"/>(bindingAuthorityId, input), and contract
    /// admission, <paramref name="admitContract"/>(contractId, value); a
    /// collaborator it does not bind is absent, as it is to the scheduler.
    /// </summary>
    public static async ValueTask<JsonObject> ExecuteSemanticExecutionGraphPlan(
        JsonObject plan,
        JsonNode? input,
        string? rootExecutionId,
        GraphProviderOperation invokeProvider,
        Func<string, JsonNode?, JsonNode?>? projectBinding = null,
        Func<string, JsonNode?, bool>? admitContract = null,
        CancellationToken cancellationToken = default)
    {
        var providers = new Dictionary<string, GraphProvider>(StringComparer.Ordinal);
        foreach (var binding in (plan["realizationOverlay"]?["providerBindings"] as JsonArray ?? []).OfType<JsonObject>())
        {
            if (binding["providerProfileId"] is not JsonValue declared || !declared.TryGetValue<string>(out var profileId)) continue;
            providers[profileId] = async (value, context, _) => ProviderResult(await invokeProvider(profileId, value?.DeepClone(), ProviderContext(context)));
        }
        GraphBindingProjector? projector = projectBinding is null ? null
            : (bindingAuthorityId, value, _) => ValueTask.FromResult(projectBinding(bindingAuthorityId, value?.DeepClone())?.DeepClone());
        Func<string, JsonNode?, CancellationToken, ValueTask<bool>>? admission = admitContract is null ? null
            : (contractId, value, _) => ValueTask.FromResult(admitContract(contractId, value?.DeepClone()));
        return await new SemanticExecutionGraphScheduler(plan, providers, projector, admission)
            .ExecuteAsync(input?.DeepClone(), rootExecutionId, cancellationToken);
    }

    /// <summary>
    /// The carrier entry with its providers supplied by one host-supplied generic
    /// provider operation: every profile the realized plan binds, except the
    /// kernel-native contract admission, is invoked as
    /// <paramref name="invokeProvider"/>(providerProfileId, input, context), exactly as the
    /// plan entry's are.
    /// </summary>
    public static ValueTask<JsonObject> ExecuteSemanticExecutionGraphThrough(
        JsonObject configuration,
        JsonNode? input,
        JsonObject? context,
        GraphProviderOperation invokeProvider,
        CancellationToken cancellationToken = default)
    {
        var plan = ResolvePlan(input, WithDeclaredProviders(configuration, context), context);
        var providers = new Dictionary<string, GraphProvider>(StringComparer.Ordinal);
        foreach (var binding in (plan["realizationOverlay"]?["providerBindings"] as JsonArray ?? []).OfType<JsonObject>())
        {
            if (binding["providerProfileId"] is not JsonValue declared || !declared.TryGetValue<string>(out var profileId)
                || profileId == NativeContractAdmissionId) continue;
            providers[profileId] = async (value, context, _) => ProviderResult(await invokeProvider(profileId, value?.DeepClone(), ProviderContext(context)));
        }
        return ExecuteSemanticExecutionGraph(
            configuration,
            input,
            providers,
            rootExecutionId: context?["rootExecutionId"]?.GetValue<string>() ?? configuration["rootExecutionId"]?.GetValue<string>(),
            rootInput: context?["rootInput"],
            cancellationToken: cancellationToken,
            context: context);
    }

    // What a host provider operation is told of the cell it serves: its identity,
    // the executing scenario's root input and the entering decomposition input,
    // null when absent.
    private static JsonObject ProviderContext(GraphExecutionContext context) => new()
    {
        ["cellId"] = context.CellId,
        ["rootInput"] = context.RootInput?.DeepClone(),
        ["decompositionInput"] = context.DecompositionInput?.DeepClone()
    };

    // A provider result envelope carries its outcomeValue member; any other value is the bare outcome.
    private static GraphProviderOutcome ProviderResult(JsonNode? result)
    {
        if (result is not JsonObject envelope || !envelope.ContainsKey("outcomeValue")) return new GraphProviderOutcome(result?.DeepClone());
        return new GraphProviderOutcome(
            envelope["outcomeValue"]?.DeepClone(),
            envelope["outcomeVariant"] is JsonValue variant && variant.TryGetValue<string>(out var named) ? named : null,
            envelope["disposition"] is JsonValue disposition && disposition.TryGetValue<string>(out var settled) ? settled : "completed");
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
    // The registry's declared providers join the runner's own; a profile both
    // declare is refused as a duplicate by the declared-provider resolver.
    private static JsonObject WithDeclaredProviders(JsonObject configuration, JsonObject? context)
    {
        if (context?["declaredProviders"] is not JsonArray declared || declared.Count == 0) return configuration;
        var merged = (JsonObject)configuration.DeepClone();
        var providers = merged["providers"] as JsonArray ?? new JsonArray();
        foreach (var entry in declared) providers.Add(entry?.DeepClone());
        merged["providers"] = providers;
        return merged;
    }

    /// <summary>
    /// The overlay a graph runner realizes for a plan that carries none, from
    /// its own overlayBindings and the registry's (declared-read port rule D15)
    /// in <paramref name="context"/>, or null when neither declares a rule. Every
    /// realization of a delivery's plan uses this, so the plan that runs and the
    /// plan its evidence names are one.
    /// </summary>
    public static JsonObject? RealizeOverlay(JsonObject graph, string digest, JsonObject configuration, JsonObject? context)
    {
        var registryRules = context?["declaredOverlayBindings"] as JsonArray;
        if (configuration["overlayBindings"] is not JsonArray bindings)
        {
            if (registryRules is not { Count: > 0 }) return null;
            bindings = new JsonArray();
        }
        // Contract admission is scheduler-native. Synthesize its binding so a
        // compiled graph that declares the mechanic does not fail for want of a
        // provider row.
        var rule = new JsonArray();
        var nativeDeclared = false;
        var ruled = new HashSet<string>(StringComparer.Ordinal);
        foreach (var node in bindings)
        {
            rule.Add(node?.DeepClone());
            if (node?["mechanicId"]?.GetValue<string>() is { } mechanicId) ruled.Add(mechanicId);
            if (node?["mechanicId"]?.GetValue<string>() == NativeContractAdmissionId) nativeDeclared = true;
        }
        // The registry's rules join the runner's; a mechanic both bind is a
        // conflict, never a silent override (declared-read port rule D15).
        foreach (var node in registryRules ?? new JsonArray())
        {
            var mechanicId = node?["mechanicId"]?.GetValue<string>()
                ?? throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_INVALID");
            if (!ruled.Add(mechanicId))
                throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_DUPLICATE:" + mechanicId);
            rule.Add(node!.DeepClone());
            if (mechanicId == NativeContractAdmissionId) nativeDeclared = true;
        }
        if (!nativeDeclared)
            rule.Add(new JsonObject
            {
                ["mechanicId"] = NativeContractAdmissionId,
                ["providerProfileId"] = NativeContractAdmissionId,
                ["providerProfileDigest"] = "sha256:" + new string('0', 64),
                ["implementationRef"] = "kernel:native-contract-admission"
            });
        return SemanticExecutionGraphOverlayProvider.BuildSemanticExecutionGraphOverlay(
            new JsonObject
            {
                ["targetId"] = configuration["targetId"]?.DeepClone(),
                ["overlayId"] = configuration["overlayId"]?.DeepClone(),
                ["bindings"] = rule
            },
            new JsonObject { ["canonicalGraph"] = graph.DeepClone(), ["canonicalGraphDigest"] = digest });
    }

    private static JsonObject ResolvePlan(JsonNode? input, JsonObject configuration, JsonObject? context)
    {
        var carrier = input is JsonObject source && source["plan"] is JsonObject plan
            ? (JsonObject)plan.DeepClone() : input as JsonObject;
        var graph = carrier?["canonicalGraph"] as JsonObject ?? carrier?["graph"] as JsonObject
            ?? throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_INPUT_MISSING");
        var digest = carrier!["canonicalGraphDigest"]?.GetValue<string>() ?? GraphCanonical.CanonicalDigest(graph);
        var overlay = carrier["realizationOverlay"] as JsonObject;
        if (overlay is null)
            overlay = RealizeOverlay(graph, digest, configuration, context)
                ?? throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_OVERLAY_MISSING");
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
