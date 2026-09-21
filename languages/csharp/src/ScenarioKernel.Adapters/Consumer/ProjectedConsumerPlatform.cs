using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Adapters.Schema;

namespace ScenarioKernel.Adapters.Consumer;

/// <summary>
/// A separately projected child application, composed from declared documents
/// (binding, execution plan, fixtures, mechanical sterility). The row is the
/// authority; no repository path is read when the documents are declared.
/// </summary>
public sealed record ProjectedApplication(
    string BindingUrl,
    JsonObject Binding,
    JsonObject Plan,
    JsonObject Fixtures,
    JsonObject MechanicalSterility,
    IReadOnlyDictionary<string, JsonObject>? NestedApplications);

public sealed record ProjectedPlatformResult(
    string Disposition,
    JsonNode? Outcome,
    JsonArray Executions,
    string? ErrorCode);

public sealed class ProjectedPlatformOptions
{
    public string? RootExecutionId { get; init; }
    public string? ParentExecutionId { get; init; }
    public string? StartNodeId { get; init; }
    public IReadOnlyList<string>? AncestryNodeIds { get; init; }
    public CancellationToken CancellationToken { get; init; }
}

/// <summary>
/// The kernel's native embodiment of the projected-consumer invocation seam.
/// It mirrors the Node consumer platform for the declared plan shapes the kernel
/// delivers: linear v1/v2 plans and graph-native v3 plans, including nested
/// projected applications. Effects dispatch through the host's governed effect
/// seam so one invocation keeps one credential context.
/// </summary>
public sealed class ProjectedConsumerPlatform
{
    public delegate ValueTask<JsonNode?> PlatformEffectDispatcher(
        string mechanicId, JsonObject configuration, JsonNode? input, string rootExecutionId, CancellationToken cancellationToken);

    private readonly PlatformEffectDispatcher? dispatcher;
    private readonly Action<JsonObject>? observationSink;

    public ProjectedConsumerPlatform(PlatformEffectDispatcher? dispatcher = null, Action<JsonObject>? observationSink = null)
    {
        this.dispatcher = dispatcher;
        this.observationSink = observationSink;
    }

    public GraphProvider GraphProvider => async (input, context, cancellationToken) =>
    {
        var value = await InvokeBindingV2Async(
            context.Configuration ?? new JsonObject(), input, context.RootExecutionId, cancellationToken).ConfigureAwait(false);
        return new GraphProviderOutcome(value);
    };

    public async ValueTask<JsonNode?> InvokeBindingV2Async(
        JsonObject rawConfiguration,
        JsonNode? input,
        string? rootExecutionId,
        CancellationToken cancellationToken)
    {
        var declared = rawConfiguration["binding"]?["configuration"] as JsonObject ?? rawConfiguration;
        if (declared["declaredApplication"] is { } declaredApplicationValue && declaredApplicationValue is not JsonObject)
            throw new InvalidOperationException("PROJECTED_CAPABILITY_DECLARED_APPLICATION_INVALID");
        var declaredApplication = declared["declaredApplication"];
        var application = declaredApplication is JsonObject declaredObject
            ? ComposeApplication(declaredObject)
            : LoadApplication(declared);
        return await InvokeBindingV2WithApplicationAsync(declared, application, input, rootExecutionId, cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary>
    /// The in-plan composed port: the declaring linear application owns the
    /// nested application declarations the port's bindingRef names, exactly as
    /// the Node consumer platform's nested-plan resolution does.
    /// </summary>
    public async ValueTask<JsonNode?> InvokeNestedProjectedPortAsync(
        ProjectedApplication parent,
        JsonObject rawConfiguration,
        JsonNode? input,
        string? rootExecutionId,
        CancellationToken cancellationToken)
    {
        var declared = rawConfiguration["binding"]?["configuration"] as JsonObject ?? rawConfiguration;
        if (declared["declaredApplication"] is { } declaredApplicationValue && declaredApplicationValue is not JsonObject)
            throw new InvalidOperationException("PROJECTED_CAPABILITY_DECLARED_APPLICATION_INVALID");
        var application = declared["declaredApplication"] is JsonObject declaredObject
            ? ComposeApplication(declaredObject)
            : declared["bindingRef"]?.GetValue<string>() is { Length: > 0 } bindingRef
                && parent.NestedApplications?.GetValueOrDefault(bindingRef) is JsonObject nestedApplication
                ? ComposeApplication(nestedApplication)
                : LoadApplication(declared);
        return await InvokeBindingV2WithApplicationAsync(declared, application, input, rootExecutionId, cancellationToken)
            .ConfigureAwait(false);
    }

    private async ValueTask<JsonNode?> InvokeBindingV2WithApplicationAsync(
        JsonObject declared,
        ProjectedApplication application,
        JsonNode? input,
        string? rootExecutionId,
        CancellationToken cancellationToken)
    {
        var required = new List<string> { "bindingDigest", "capabilityAuthorityDigest", "requestPath", "lineageMode" };
        if (StringValue(declared, "resultMode") != "replace-carrier") required.Add("resultPath");
        if (declared["declaredApplication"] is null && StringValue(declared, "bindingRef") is not { Length: > 0 }) required.Add("bindingRef");
        var missing = required.Where(property => StringValue(declared, property) is not { Length: > 0 }).ToList();
        if (missing.Count > 0)
            throw new InvalidOperationException($"PROJECTED_CAPABILITY_V2_CONFIGURATION_MISSING: '{string.Join(",", missing)}'");
        if (StringValue(declared, "lineageMode") != "retain-nested-execution")
            throw new InvalidOperationException($"PROJECTED_CAPABILITY_LINEAGE_MODE_UNSUPPORTED: '{StringValue(declared, "lineageMode")}'");
        if (input is not JsonObject)
            throw new InvalidOperationException("PROJECTED_CAPABILITY_PARENT_CARRIER_REQUIRED");
        if (declared["invocationCondition"] is { } conditionNode)
        {
            if (conditionNode is not JsonObject condition
                || StringValue(condition, "path") is not { Length: > 0 }
                || !condition.ContainsKey("equals")
                || StringValue(condition, "whenFalse") != "preserve-carrier")
                throw new InvalidOperationException("PROJECTED_CAPABILITY_INVOCATION_CONDITION_INVALID");
            if (!JsonNode.DeepEquals(ValueAt(input, StringValue(condition, "path")!), condition["equals"]))
                return input.DeepClone();
        }
        var requestPath = StringValue(declared, "requestPath")!;
        var request = ValueAt(input, requestPath);
        if (request is null)
            throw new InvalidOperationException($"PROJECTED_CAPABILITY_REQUEST_PATH_MISSING: '{requestPath}'");
        var observedBindingDigest = GraphCanonical.Sha256(application.Binding);
        var declaredBindingDigest = StringValue(declared, "bindingDigest");
        if (observedBindingDigest != declaredBindingDigest)
            throw new InvalidOperationException(
                $"PROJECTED_CAPABILITY_BINDING_DIGEST_MISMATCH: expected '{declaredBindingDigest}' observed '{observedBindingDigest}'");
        var observedAuthorityDigest = application.Plan["executionEmbodimentPlanType"]?.GetValue<string>() == "consumer-execution-embodiment-plan.v3"
            ? application.Plan["canonicalGraph"]?["authority"]?["authorityDigest"]?.GetValue<string>()
            : application.Plan["source"]?["capabilityAuthorityDigest"]?.GetValue<string>();
        var declaredAuthorityDigest = StringValue(declared, "capabilityAuthorityDigest");
        if (observedAuthorityDigest != declaredAuthorityDigest)
            throw new InvalidOperationException(
                $"PROJECTED_CAPABILITY_AUTHORITY_DIGEST_MISMATCH: expected '{declaredAuthorityDigest}' observed '{observedAuthorityDigest}'");
        var result = await ExecutePlanAsync(
            application, request, new ProjectedPlatformOptions { RootExecutionId = rootExecutionId }, cancellationToken)
            .ConfigureAwait(false);
        if (result.Disposition is not ("terminated" or "completed"))
            throw new InvalidOperationException(
                $"PROJECTED_CAPABILITY_INVOCATION_FAILED: {result.ErrorCode ?? result.Disposition}");
        if (StringValue(declared, "resultMode") == "replace-carrier") return result.Outcome;
        return BindValueAt(input, StringValue(declared, "resultPath")!, result.Outcome);
    }

    public static ProjectedApplication ComposeApplication(JsonObject declaredApplication)
    {
        var binding = ParseDocument(DeclaredDocument(declaredApplication, "bindingDocument"), "CONSUMER_APPLICATION_BINDING");
        AdmitBindingType(binding);
        var encodedPlan = DeclaredDocument(declaredApplication, "executionPlanDocument");
        var observedDigest = $"sha256:{Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(encodedPlan))).ToLowerInvariant()}";
        if (observedDigest != binding["executionPlanDigest"]?.GetValue<string>())
            throw new InvalidOperationException(
                $"CONSUMER_EXECUTION_PLAN_DIGEST_MISMATCH: expected '{binding["executionPlanDigest"]?.GetValue<string>()}' observed '{observedDigest}'");
        var plan = ParseDocument(encodedPlan, "CONSUMER_EXECUTION_PLAN");
        AdmitPlan(binding, plan);
        var fixtures = ParseDocument(DeclaredDocument(declaredApplication, "fixturesDocument"), "CONSUMER_APPLICATION_FIXTURES");
        var sterility = ParseDocument(DeclaredDocument(declaredApplication, "mechanicalSterilityDocument"), "CONSUMER_APPLICATION_STERILITY");
        return new ProjectedApplication("declared-application:composition", binding, plan, fixtures, sterility,
            DeclaredNestedApplications(declaredApplication));
    }

    public static ProjectedApplication LoadApplication(JsonObject declared)
    {
        var bindingRef = StringValue(declared, "bindingRef")
            ?? throw new InvalidOperationException("PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING");
        var bindingBase = StringValue(declared, "bindingBase");
        if (bindingBase is null || !Path.IsPathRooted(bindingBase))
            bindingBase = Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), bindingBase ?? string.Empty));
        var bindingPath = Path.GetFullPath(Path.Combine(bindingBase, bindingRef));
        var binding = ParseDocument(File.ReadAllText(bindingPath), "CONSUMER_APPLICATION_BINDING");
        AdmitBindingType(binding);
        var planPath = Path.GetFullPath(Path.Combine(Path.GetDirectoryName(bindingPath)!, binding["executionPlan"]!.GetValue<string>()));
        var encodedPlan = File.ReadAllText(planPath);
        var observedDigest = $"sha256:{Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(encodedPlan))).ToLowerInvariant()}";
        if (observedDigest != binding["executionPlanDigest"]?.GetValue<string>())
            throw new InvalidOperationException(
                $"CONSUMER_EXECUTION_PLAN_DIGEST_MISMATCH: expected '{binding["executionPlanDigest"]?.GetValue<string>()}' observed '{observedDigest}'");
        var plan = ParseDocument(encodedPlan, "CONSUMER_EXECUTION_PLAN");
        AdmitPlan(binding, plan);
        var fixtures = ParseDocument(File.ReadAllText(
            Path.GetFullPath(Path.Combine(Path.GetDirectoryName(bindingPath)!, binding["fixtures"]!.GetValue<string>()))), "CONSUMER_APPLICATION_FIXTURES");
        var sterility = ParseDocument(File.ReadAllText(
            Path.GetFullPath(Path.Combine(Path.GetDirectoryName(bindingPath)!, binding["mechanicalSterility"]!.GetValue<string>()))), "CONSUMER_APPLICATION_STERILITY");
        return new ProjectedApplication(bindingPath, binding, plan, fixtures, sterility, null);
    }

    public async Task<ProjectedPlatformResult> ExecutePlanAsync(
        ProjectedApplication application,
        JsonNode? input,
        ProjectedPlatformOptions options,
        CancellationToken cancellationToken)
    {
        if (application.Plan["executionEmbodimentPlanType"]?.GetValue<string>() == "consumer-execution-embodiment-plan.v3")
            return await ExecuteGraphPlanAsync(application, input ?? new JsonObject(), options, cancellationToken).ConfigureAwait(false);
        return await ExecuteLinearPlanAsync(application, input, options, cancellationToken).ConfigureAwait(false);
    }

    private async Task<ProjectedPlatformResult> ExecuteLinearPlanAsync(
        ProjectedApplication application,
        JsonNode? input,
        ProjectedPlatformOptions options,
        CancellationToken cancellationToken)
    {
        var plan = application.Plan;
        var bindings = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var binding in (plan["mechanicBindings"] as JsonArray)?.OfType<JsonObject>() ?? [])
            bindings[Text(binding, "bindingId")] = binding;
        var nodes = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var node in (plan["nodes"] as JsonArray)?.OfType<JsonObject>() ?? [])
            nodes[Text(node, "nodeId")] = node;
        var contractBinding = bindings.GetValueOrDefault("contract-admission")
            ?? throw new InvalidOperationException("CONSUMER_EXECUTION_PLAN_CONTRACT_BINDING_MISSING");
        using var admission = new SemanticContractCatalogAdmission(
            (JsonObject)contractBinding["configuration"]!["contractAuthorities"]!.DeepClone());
        var rootExecutionId = options.RootExecutionId ?? $"{Text(plan, "capabilityId")}.execution";
        var rootInput = input?.DeepClone();
        var executions = new JsonArray();
        var visited = new HashSet<string>(StringComparer.Ordinal);
        var nodeId = options.StartNodeId ?? Text(plan, "rootNodeId");
        var admittedInput = input;
        var parentExecutionId = options.ParentExecutionId;
        while (nodeId is not null)
        {
            if (!visited.Add(nodeId)) throw new InvalidOperationException($"CONSUMER_EXECUTION_PLAN_CYCLE: '{nodeId}'.");
            var node = nodes.GetValueOrDefault(nodeId)
                ?? throw new InvalidOperationException($"CONSUMER_EXECUTION_PLAN_NODE_MISSING: '{nodeId}'.");
            var executionId = parentExecutionId is null ? rootExecutionId : $"{rootExecutionId}.{nodeId}";
            var scenario = (JsonObject)node["scenario"]!;
            var outcomeContract = scenario["outcome"]!["contract"]!["contractId"]!.GetValue<string>();
            string? failure = null;
            JsonNode? produced = null;
            try
            {
                produced = admittedInput;
                foreach (var operation in (node["operations"] as JsonArray)?.OfType<JsonObject>() ?? [])
                {
                    if (operation["kind"]?.GetValue<string>() == "invoke-scenario")
                    {
                        var scenarioNodeId = Text(operation, "scenarioNodeId");
                        if (string.Equals(scenarioNodeId, nodeId, StringComparison.Ordinal)
                            || (options.AncestryNodeIds?.Contains(scenarioNodeId, StringComparer.Ordinal) ?? false))
                            throw new InvalidOperationException($"CONSUMER_EXECUTION_PLAN_RECURSIVE_SCENARIO: '{scenarioNodeId}'.");
                        var nested = await ExecuteLinearPlanAsync(application, produced, new ProjectedPlatformOptions
                        {
                            RootExecutionId = rootExecutionId,
                            ParentExecutionId = executionId,
                            StartNodeId = scenarioNodeId,
                            AncestryNodeIds = [.. options.AncestryNodeIds ?? [], nodeId],
                            CancellationToken = cancellationToken
                        }, cancellationToken).ConfigureAwait(false);
                        if (nested.Disposition is "failed" or "rejected")
                            throw new InvalidOperationException(
                                nested.ErrorCode ?? $"CONSUMER_EXECUTION_PLAN_NESTED_{nested.Disposition.ToUpperInvariant()}");
                        produced = nested.Outcome;
                        foreach (var execution in nested.Executions) executions.Add(execution?.DeepClone());
                        continue;
                    }
                    var bindingId = Text(operation, "mechanicBindingId");
                    var binding = bindings.GetValueOrDefault(bindingId)
                        ?? throw new InvalidOperationException($"CONSUMER_EXECUTION_PLAN_BINDING_MISSING: '{bindingId}'.");
                    produced = await InvokeMechanicBindingAsync(application, binding, produced, rootInput, rootExecutionId, cancellationToken)
                        .ConfigureAwait(false);
                }
            }
            catch (Exception error)
            {
                failure = error.Message;
            }
            if (failure is not null)
            {
                executions.Add(ExecutionRecord(executionId, rootExecutionId, parentExecutionId, Text(scenario, "scenarioId"), "failed"));
                return new ProjectedPlatformResult("failed", null, executions, failure);
            }
            var inputContract = scenario["input"]!["contract"]!["contractId"]!.GetValue<string>();
            if (!await admission.AdmitsAsync(inputContract, admittedInput, cancellationToken).ConfigureAwait(false))
            {
                executions.Add(ExecutionRecord(executionId, rootExecutionId, parentExecutionId, Text(scenario, "scenarioId"), "rejected"));
                return new ProjectedPlatformResult("rejected", null, executions, null);
            }
            if (!await admission.AdmitsAsync(outcomeContract, produced, cancellationToken).ConfigureAwait(false))
            {
                executions.Add(ExecutionRecord(executionId, rootExecutionId, parentExecutionId, Text(scenario, "scenarioId"), "rejected"));
                return new ProjectedPlatformResult("rejected", produced, executions, null);
            }
            var disposition = scenario["outcome"]?["terminal"]?.GetValue<bool>() == true ? "terminated" : "completed";
            executions.Add(ExecutionRecord(executionId, rootExecutionId, parentExecutionId, Text(scenario, "scenarioId"), disposition));
            if (node["transition"] is not JsonObject transition)
                return new ProjectedPlatformResult(disposition, produced, executions, null);
            var nextNodeId = Text(transition, "nextNodeId");
            if (transition["mechanicBindingId"] is not JsonValue transitionBindingValue
                || transitionBindingValue.GetValue<string>() is not { Length: > 0 } transitionBindingId)
            {
                admittedInput = produced;
            }
            else
            {
                var transitionBinding = bindings.GetValueOrDefault(transitionBindingId)
                    ?? throw new InvalidOperationException($"CONSUMER_EXECUTION_PLAN_BINDING_MISSING: '{transitionBindingId}'.");
                admittedInput = await InvokeMechanicBindingAsync(application, transitionBinding, produced, rootInput, rootExecutionId, cancellationToken)
                    .ConfigureAwait(false);
            }
            parentExecutionId = executionId;
            nodeId = nextNodeId;
        }
        throw new InvalidOperationException("CONSUMER_EXECUTION_PLAN_TERMINATED_WITHOUT_RESULT");
    }

    private async ValueTask<JsonNode?> InvokeMechanicBindingAsync(
        ProjectedApplication application,
        JsonObject binding,
        JsonNode? input,
        JsonNode? rootInput,
        string rootExecutionId,
        CancellationToken cancellationToken)
    {
        var configuration = binding["configuration"] as JsonObject ?? new JsonObject();
        if (binding["mechanicType"]?.GetValue<string>() == "state-projection")
            return ProjectState(configuration, input, rootInput);
        var capability = Text(binding, "providerCapabilityId");
        switch (capability)
        {
            case "sda-authority-transformation-port.v1":
                return new SemanticTransformationEngine().Transform(
                    configuration["expression"] as JsonObject
                        ?? throw new InvalidOperationException("CONSUMER_EXECUTION_PLAN_MECHANIC_CONFIGURATION_INVALID"),
                    input, rootInput);
            case OsEnvironmentCredentialProvider.PlatformCapabilityId:
                return OsEnvironmentCredentialProvider.Bind(configuration, input, rootExecutionId);
            case "sda-external-credential-reference-binding-port.v1":
            case "sda-governed-http-exchange-port.v1":
            case "sda-credential-vault-port.v1":
                return await DispatchEffectAsync(capability, configuration, input, rootExecutionId, cancellationToken).ConfigureAwait(false);
            case "sda-projected-capability-invocation-port.v2":
                return await InvokeNestedProjectedPortAsync(application, configuration, input, rootExecutionId, cancellationToken)
                    .ConfigureAwait(false);
            default:
                throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: '{capability}'");
        }
    }

    private static JsonNode? ProjectState(JsonObject configuration, JsonNode? input, JsonNode? rootInput)
    {
        var capability = configuration["platformCapabilityId"]?.GetValue<string>();
        if (capability == "sda-declarative-state-projection.v1") return configuration["output"]?.DeepClone();
        if (configuration["expression"] is JsonObject expression)
            return new SemanticTransformationEngine().Transform(expression, input, rootInput);
        throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: '{capability}'");
    }

    private ValueTask<JsonNode?> DispatchEffectAsync(
        string capability, JsonObject configuration, JsonNode? input, string rootExecutionId, CancellationToken cancellationToken)
    {
        if (dispatcher is null)
            throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: '{capability}'");
        return dispatcher(capability, configuration, input, rootExecutionId, cancellationToken);
    }

    private async Task<ProjectedPlatformResult> ExecuteGraphPlanAsync(
        ProjectedApplication application,
        JsonNode input,
        ProjectedPlatformOptions options,
        CancellationToken cancellationToken)
    {
        var plan = application.Plan;
        var pureProvider = SemanticExecutionGraphMechanicProvider.CreateMechanicProvider();
        GraphProvider projectedPort = async (cellInput, context, token) =>
        {
            var value = await InvokeNestedProjectedPortAsync(
                application, context.Configuration ?? new JsonObject(), cellInput, context.RootExecutionId, token).ConfigureAwait(false);
            return new GraphProviderOutcome(value);
        };
        var providers = new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
        {
            ["sda-semantic-value-graph-provider.v1"] = pureProvider,
            ["sda-schema-contract-admission.v1"] = pureProvider,
            ["node:provider:sda-projected-capability-invocation-port.v2"] = projectedPort,
            ["csharp:provider:sda-projected-capability-invocation-port.v2"] = projectedPort
        };
        if (dispatcher is not null)
        {
            providers["sda-platform-effect-graph-provider.v1"] = SemanticExecutionGraphEffectProvider.CreatePlatformEffectProvider(
                (mechanicId, configuration, effectInput, _, _, token) =>
                    dispatcher(mechanicId, configuration, effectInput, options.RootExecutionId ?? string.Empty, token));
        }
        var carrier = new JsonObject { ["plan"] = plan.DeepClone(), ["input"] = input.DeepClone() };
        GraphBindingProjector? projectBinding = null;
        if (plan["bindingAuthorities"] is JsonArray)
        {
            projectBinding = (bindingAuthorityId, edgeInput, _) => ValueTask.FromResult(ProjectEdgeBinding(plan, bindingAuthorityId, edgeInput, input));
        }
        var graphResult = await SemanticExecutionGraphExecutionProvider.ExecuteSemanticExecutionGraph(
            new JsonObject(), carrier, providers, projectBinding,
            rootExecutionId: options.RootExecutionId,
            rootInput: input,
            cancellationToken: cancellationToken,
            observationSink: observationSink).ConfigureAwait(false);
        var disposition = graphResult["disposition"]?.GetValue<string>() ?? "failed";
        var outcome = graphResult["outcome"]?.DeepClone();
        string? errorCode = null;
        if (disposition is "failed" or "rejected" && outcome is JsonObject failure)
            errorCode = failure["message"]?.GetValue<string>() ?? failure["code"]?.GetValue<string>();
        return new ProjectedPlatformResult(
            disposition == "completed" ? "terminated" : disposition,
            outcome,
            new JsonArray(),
            errorCode);
    }

    private static JsonNode? ProjectEdgeBinding(JsonObject plan, string bindingAuthorityId, JsonNode? edgeInput, JsonNode? rootInput)
    {
        var authority = (plan["bindingAuthorities"] as JsonArray)?.OfType<JsonObject>()
            .FirstOrDefault(item => item["id"]?.GetValue<string>() == bindingAuthorityId)
            ?? throw new InvalidOperationException($"EDGE_BINDING_AUTHORITY_MISSING: '{bindingAuthorityId}'");
        return ProjectedEdgeBindings.Project(authority, edgeInput, rootInput);
    }

    private static JsonObject ExecutionRecord(
        string executionId, string rootExecutionId, string? parentExecutionId, string scenarioId, string disposition) => new()
    {
        ["executionId"] = executionId,
        ["rootExecutionId"] = rootExecutionId,
        ["parentExecutionId"] = parentExecutionId,
        ["scenarioId"] = scenarioId,
        ["disposition"] = disposition,
        ["outcome"] = null
    };

    private static void AdmitBindingType(JsonObject binding)
    {
        var bindingType = binding["bindingType"]?.GetValue<string>();
        if (bindingType is not ("projected-consumer-application-binding.v2" or "projected-consumer-application-binding.v3"))
            throw new InvalidOperationException($"CONSUMER_EXECUTION_PLAN_REQUIRED: '{bindingType ?? "unversioned"}'.");
    }

    private static void AdmitPlan(JsonObject binding, JsonObject plan)
    {
        var bindingType = binding["bindingType"]!.GetValue<string>();
        var planType = plan["executionEmbodimentPlanType"]?.GetValue<string>();
        var admitted = bindingType == "projected-consumer-application-binding.v3"
            ? planType == "consumer-execution-embodiment-plan.v3"
            : planType is "consumer-execution-embodiment-plan.v1" or "consumer-execution-embodiment-plan.v2";
        if (!admitted || plan["target"]?.GetValue<string>() != "node")
            throw new InvalidOperationException("CONSUMER_EXECUTION_PLAN_NOT_ADMITTED");
    }

    private static IReadOnlyDictionary<string, JsonObject>? DeclaredNestedApplications(JsonObject declaredApplication)
    {
        if (declaredApplication["nestedApplications"] is not JsonObject nested) return null;
        var applications = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var entry in nested)
        {
            if (entry.Key.Length == 0 || entry.Value is not JsonObject application)
                throw new InvalidOperationException("DECLARED_APPLICATION_NESTED_INVALID");
            applications[entry.Key] = application;
        }
        return applications;
    }

    private static string DeclaredDocument(JsonObject declaredApplication, string name)
    {
        var text = declaredApplication[name]?.GetValue<string>();
        if (string.IsNullOrEmpty(text))
            throw new InvalidOperationException($"DECLARED_APPLICATION_DOCUMENT_MISSING: '{name}'");
        return text;
    }

    private static JsonObject ParseDocument(string text, string label) =>
        JsonNode.Parse(text) as JsonObject ?? throw new InvalidOperationException($"CONSUMER_APPLICATION_{label}_INVALID");

    private static string Text(JsonObject source, string property) =>
        source[property]?.GetValue<string>() is { Length: > 0 } value
            ? value : throw new InvalidOperationException($"CONSUMER_EXECUTION_PLAN_INVALID_{property.ToUpperInvariant()}");

    private static string? StringValue(JsonObject? source, string property) =>
        source?[property] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    private static JsonNode? ValueAt(JsonNode? source, string dottedPath) =>
        dottedPath.Split('.', StringSplitOptions.RemoveEmptyEntries)
            .Aggregate(source, (current, segment) => current?[segment]);

    private static JsonNode? BindValueAt(JsonNode? source, string dottedPath, JsonNode? value)
    {
        var segments = dottedPath.Split('.', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length == 0) throw new InvalidOperationException("PROJECTED_CAPABILITY_RESULT_PATH_MISSING");
        if (segments.Any(segment => segment is "__proto__" or "prototype" or "constructor"))
            throw new InvalidOperationException($"PROJECTED_CAPABILITY_RESULT_PATH_INVALID: '{dottedPath}'");
        var result = source?.DeepClone() as JsonObject ?? new JsonObject();
        var target = result;
        foreach (var segment in segments[..^1])
        {
            var current = target[segment];
            if (current is null) target[segment] = new JsonObject();
            else if (current is not JsonObject)
                throw new InvalidOperationException($"PROJECTED_CAPABILITY_RESULT_PATH_INVALID: '{dottedPath}'");
            target = (JsonObject)target[segment]!;
        }
        target[segments[^1]] = value?.DeepClone();
        return result;
    }
}
