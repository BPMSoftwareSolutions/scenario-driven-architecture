using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.InMemory;
using ScenarioKernel.Adapters.Schema;
using ScenarioKernel.Adapters.Telemetry;
using ScenarioKernel.Contracts;
using ScenarioKernel.Execution;

namespace ScenarioKernel.Adapters.Consumer;

/// <summary>
/// Generic authority-driven consumer host for projected C# seams. It owns all
/// physical execution, document, validation, telemetry, fixture, and delivery
/// mechanics; projected consumers supply only authority references.
/// </summary>
public static class AdmittedConsumerPlatform
{
    public static async Task<int> RunAsync(
        string bindingRelativePath,
        string[] arguments,
        CancellationToken cancellationToken = default)
    {
        var application = LoadApplication(ResolveBindingPath(bindingRelativePath));
        if (arguments.Length > 0 && string.Equals(arguments[0], "--test", StringComparison.Ordinal))
        {
            var proof = await ProveFixturesAsync(application, cancellationToken);
            Console.WriteLine(proof.ToJsonString());
            return proof["disposition"]?.GetValue<string>() == "ADMITTED" ? 0 : 1;
        }

        if (arguments.Length != 1)
            throw new InvalidOperationException("Expected one JSON-encoded canonical input argument or --test.");
        var input = JsonNode.Parse(arguments[0]) ?? throw new InvalidOperationException("Canonical input is empty.");
        var result = await ExecuteApplicationAsync(application, input, cancellationToken);
        Console.WriteLine(result.ToJsonObject().ToJsonString());
        return 0;
    }

    public static async Task<ConsumerExecutionResult> ExecuteAsync(
        string bindingPath,
        JsonNode input,
        CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var application = LoadApplication(ResolveBindingPath(bindingPath));
        return await ExecuteApplicationAsync(application, input, cancellationToken);
    }

    public static ValueTask<JsonNode?> QueryAsync(
        string bindingPath,
        JsonNode profile,
        string queryId,
        JsonObject? parameters = null,
        CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var application = LoadApplication(ResolveBindingPath(bindingPath));
        var catalog = application.Query["inspectableQueryCatalog"] as JsonObject
            ?? throw new InvalidOperationException("MISSING_SDA_PLATFORM_CAPABILITY: inspectable query catalog is absent.");
        var definition = catalog["queries"]?.AsArray()
            .Select(node => node as JsonObject)
            .SingleOrDefault(node => node?["queryId"]?.GetValue<string>() == queryId);
        if (definition is null)
            throw new InvalidOperationException($"UNKNOWN_QUERY: '{queryId}' is not declared in this catalog.");
        if (!string.Equals(definition["status"]?.GetValue<string>(), "IMPLEMENTED", StringComparison.Ordinal) ||
            definition["expression"] is not JsonObject expression)
        {
            throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: query '{queryId}' is declared but not implemented.");
        }

        var scope = new JsonObject
        {
            ["profile"] = profile.DeepClone(),
            ["params"] = (parameters ?? new JsonObject()).DeepClone()
        };
        return ValueTask.FromResult(new SemanticTransformationEngine().Transform(expression, scope, scope));
    }

    private static string ResolveBindingPath(string bindingPath) =>
        Path.IsPathRooted(bindingPath) ? bindingPath : Path.Combine(AppContext.BaseDirectory, bindingPath);

    private static ConsumerApplication LoadApplication(string bindingPath)
    {
        var binding = ReadObject(bindingPath);
        var directory = Path.GetDirectoryName(bindingPath)!;
        JsonObject ReadReference(string property) =>
            ReadObject(Path.GetFullPath(Path.Combine(directory, binding[property]!.GetValue<string>())));
        return new ConsumerApplication(
            ReadReference("capability"),
            ReadReference("query"),
            ReadReference("fixtures"),
            directory);
    }

    private static JsonObject ReadObject(string path) =>
        JsonNode.Parse(File.ReadAllText(path)) as JsonObject
        ?? throw new InvalidOperationException($"Authority document '{path}' is not an object.");

    private static async Task<ConsumerExecutionResult> ExecuteApplicationAsync(
        ConsumerApplication application,
        JsonNode input,
        CancellationToken cancellationToken)
    {
        var graph = application.Query["authorityGraph"]!.AsObject();
        using var schemas = graph["contractAuthorities"] is null ? null : CreateSchemaRegistry(graph);
        IContractValidator validator = schemas is null
            ? new PassthroughContractValidator()
            : new JsonSchemaContractValidator(schemas);
        var observer = new InMemoryExecutionObserver();
        var rootInput = input.DeepClone();
        var rootExecutionId = $"{application.Capability["capabilityId"]!.GetValue<string>()}.execution";
        var ports = CreatePortHandlers(graph, rootInput, rootExecutionId, application.RootDirectory);
        var authorities = CreateExecutionAuthorities(graph, ports);
        var kernel = new global::ScenarioKernel.ScenarioKernel(
            validator,
            new InMemoryExecutionAuthorityResolver(authorities),
            new InMemorySemanticExecutor(),
            new global::ScenarioKernel.DispositionResolver(),
            observer);
        var scenarios = graph["scenarios"]!.AsArray()
            .Select(node => ParseScenario(node!.AsObject()))
            .ToDictionary(scenario => scenario.ScenarioId, StringComparer.Ordinal);
        var transitions = graph["transitions"]!.AsArray()
            .Select(node => node!.AsObject())
            .ToDictionary(node => node["from"]!["scenarioId"]!.GetValue<string>(), StringComparer.Ordinal);
        var executionResults = new JsonArray();
        var scenarioId = application.Capability["rootScenarioId"]!.GetValue<string>();
        string? parentExecutionId = null;
        JsonNode? admittedInput = input.DeepClone();
        var visited = new HashSet<string>(StringComparer.Ordinal);

        while (scenarioId is not null)
        {
            if (!visited.Add(scenarioId))
                throw new InvalidOperationException($"Consumer execution cycle reached '{scenarioId}'.");
            var scenario = scenarios[scenarioId];
            var executionId = parentExecutionId is null ? rootExecutionId : $"{rootExecutionId}.{scenarioId}";
            var execution = await kernel.ExecuteAsync(
                scenario, executionId, rootExecutionId, admittedInput, parentExecutionId, cancellationToken);
            var outcome = ToNode(execution.Outcome);
            executionResults.Add(new JsonObject
            {
                ["executionId"] = execution.ExecutionId,
                ["rootExecutionId"] = execution.RootExecutionId,
                ["parentExecutionId"] = execution.ParentExecutionId,
                ["scenarioId"] = execution.ScenarioId,
                ["disposition"] = execution.Disposition,
                ["outcome"] = outcome?.DeepClone()
            });
            if (execution.Disposition is "rejected" or "failed")
                return Result(execution.Disposition, outcome, executionResults, observer.Observations);
            if (!transitions.TryGetValue(scenarioId, out var transition))
                return Result(execution.Disposition ?? "completed", outcome, executionResults, observer.Observations);
            admittedInput = ProjectTransition(graph, transition, outcome, rootInput);
            parentExecutionId = executionId;
            scenarioId = transition["to"]!["scenarioId"]!.GetValue<string>();
        }
        throw new InvalidOperationException("Consumer scenario circuit has no terminal outcome.");
    }

    private static KernelSchemaRegistry CreateSchemaRegistry(JsonObject graph)
    {
        var contracts = graph["contractAuthorities"]!["contracts"]!.AsObject();
        var resolved = new List<KeyValuePair<string, JsonDocument>>();
        foreach (var contract in contracts)
        {
            var schema = ResolveSchemaReferences(contract.Value!["schema"]!, contracts);
            resolved.Add(new KeyValuePair<string, JsonDocument>(
                contract.Key,
                JsonDocument.Parse(schema.ToJsonString())));
        }
        return new KernelSchemaRegistry(resolved);
    }

    private static JsonNode ResolveSchemaReferences(JsonNode node, JsonObject contracts)
    {
        if (node is JsonArray array)
            return new JsonArray(array.Select(item => item is null ? null : ResolveSchemaReferences(item, contracts)).ToArray());
        if (node is not JsonObject source) return node.DeepClone();
        if (source["$ref"] is JsonValue referenceValue)
        {
            var reference = referenceValue.GetValue<string>();
            var match = contracts.FirstOrDefault(contract =>
                string.Equals(contract.Value?["schemaRef"]?.GetValue<string>(), reference, StringComparison.Ordinal) ||
                string.Equals(Path.GetFileName(contract.Value?["schemaRef"]?.GetValue<string>()), Path.GetFileName(reference), StringComparison.Ordinal) ||
                string.Equals(contract.Value?["schema"]?["$id"]?.GetValue<string>(), reference, StringComparison.Ordinal) ||
                contract.Value?["schema"]?["$id"]?.GetValue<string>().EndsWith($"/{reference}", StringComparison.Ordinal) == true);
            if (match.Value is null)
                throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: schema reference '{reference}' is unresolved.");
            return ResolveSchemaReferences(match.Value["schema"]!, contracts);
        }
        var result = new JsonObject();
        foreach (var property in source)
            result[property.Key] = property.Value is null ? null : ResolveSchemaReferences(property.Value, contracts);
        return result;
    }

    private static IReadOnlyDictionary<string, IExecutionHandler> CreatePortHandlers(
        JsonObject graph,
        JsonNode rootInput,
        string rootExecutionId,
        string rootDirectory)
    {
        var bindings = graph["interfaceAuthority"]!["portBindings"]!.AsArray();
        return bindings.ToDictionary(
            node => node!["portId"]!.GetValue<string>(),
            node => (IExecutionHandler)new AuthorityPortHandler(node!.AsObject(), rootInput, rootExecutionId, rootDirectory),
            StringComparer.Ordinal);
    }

    private static IEnumerable<ExecutionAuthority> CreateExecutionAuthorities(
        JsonObject graph,
        IReadOnlyDictionary<string, IExecutionHandler> ports) =>
        graph["executionAuthorities"]!.AsArray().Select(node =>
        {
            var authority = node!.AsObject();
            var handlers = authority["operations"]!.AsArray().Select(operation =>
            {
                var portId = operation!["portId"]?.GetValue<string>()
                    ?? throw new InvalidOperationException("MISSING_SDA_PLATFORM_CAPABILITY: C# consumer host requires invoke-port authority.");
                return ports[portId];
            }).ToArray();
            return new ExecutionAuthority(
                authority["id"]!.GetValue<string>(),
                new CompositeExecutionHandler(handlers));
        });

    private static JsonNode? ProjectTransition(
        JsonObject graph,
        JsonObject transition,
        JsonNode? outcome,
        JsonNode rootInput)
    {
        var fromContract = transition["from"]!["contractId"]!.GetValue<string>();
        var toContract = transition["to"]!["contractId"]!.GetValue<string>();
        if (string.Equals(fromContract, toContract, StringComparison.Ordinal)) return outcome?.DeepClone();
        var bindingId = transition["bindingAuthorityId"]?.GetValue<string>()
            ?? throw new InvalidOperationException("MISSING_SDA_PLATFORM_CAPABILITY: transition projection authority is absent.");
        var binding = graph["interfaceAuthority"]!["projectionBindings"]!.AsArray()
            .Select(node => node!.AsObject())
            .Single(node => node["projectionId"]!.GetValue<string>() == bindingId);
        var capability = binding["platformCapabilityId"]!.GetValue<string>();
        if (capability == "sda-declarative-state-projection.v1")
            return binding["configuration"]!["output"]?.DeepClone();
        if (capability == "sda-authority-state-projection.v1")
            return new SemanticTransformationEngine().Transform(
                binding["configuration"]!["expression"]!.AsObject(), outcome, rootInput);
        throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: '{capability}'");
    }

    private static Scenario ParseScenario(JsonObject node) => new(
        node["scenarioId"]!.GetValue<string>(),
        new ScenarioInput(
            node["input"]!["inputId"]!.GetValue<string>(),
            new ContractReference(node["input"]!["contract"]!["contractId"]!.GetValue<string>())),
        new ScenarioEvent(
            node["event"]!["eventId"]!.GetValue<string>(),
            node["event"]!["executionAuthorityId"]!.GetValue<string>()),
        new ScenarioOutcome(
            node["outcome"]!["outcomeId"]!.GetValue<string>(),
            new ContractReference(node["outcome"]!["contract"]!["contractId"]!.GetValue<string>()),
            Terminal: node["outcome"]!["terminal"]?.GetValue<bool>() ?? false),
        node["name"]?.GetValue<string>());

    private static ConsumerExecutionResult Result(
        string disposition,
        JsonNode? outcome,
        JsonArray executions,
        IReadOnlyList<ExecutionStepObservation> observations) =>
        new(
            disposition,
            outcome?.DeepClone(),
            new JsonArray(executions.Select(node => node?.DeepClone()).ToArray()),
            new JsonArray(observations.Select(observation => JsonSerializer.SerializeToNode(observation)).ToArray()));

    private static JsonNode? ToNode(object? value) => value switch
    {
        null => null,
        JsonNode node => node,
        JsonElement element => JsonNode.Parse(element.GetRawText()),
        _ => JsonSerializer.SerializeToNode(value)
    };

    private static async Task<JsonObject> ProveFixturesAsync(
        ConsumerApplication application,
        CancellationToken cancellationToken)
    {
        var results = new JsonArray();
        var admitted = true;
        foreach (var fixtureNode in application.Fixtures["fixtures"]!.AsArray())
        {
            var fixture = fixtureNode!.AsObject();
            var result = await ExecuteApplicationAsync(application, fixture["input"]!.DeepClone(), cancellationToken);
            var expected = fixture["expected"]!.AsObject();
            var findings = EvaluateFixture(result.ToJsonObject(), expected);
            if (findings.Count > 0) admitted = false;
            results.Add(new JsonObject
            {
                ["fixtureId"] = fixture["fixtureId"]!.GetValue<string>(),
                ["disposition"] = findings.Count == 0 ? "PASS" : "FAIL",
                ["actualDisposition"] = result.Disposition,
                ["actualScenarioSequence"] = new JsonArray(result.Executions.Select(node => JsonValue.Create(node?["scenarioId"]?.GetValue<string>())).ToArray()),
                ["findings"] = findings
            });
        }
        var resolution = application.Query["mechanicResolution"]!["disposition"]!.GetValue<string>();
        var origin = application.Query["executableOrigin"]!["disposition"]!.GetValue<string>();
        admitted = admitted && resolution == "RESOLVED" && origin == "PROJECTED_ONLY";
        return new JsonObject
        {
            ["proofType"] = "projected-csharp-consumer-conformance.v1",
            ["projectionTarget"] = "csharp",
            ["mechanicResolution"] = resolution,
            ["executableOrigin"] = origin,
            ["fixtures"] = results,
            ["disposition"] = admitted ? "ADMITTED" : "REJECTED"
        };
    }

    private static JsonArray EvaluateFixture(JsonObject result, JsonObject expected)
    {
        var findings = new JsonArray();
        if (result["disposition"]!.GetValue<string>() != expected["disposition"]!.GetValue<string>())
            findings.Add("DISPOSITION_MISMATCH");
        var actualSequence = result["executions"]!.AsArray().Select(node => node!["scenarioId"]!.GetValue<string>()).ToArray();
        var expectedSequence = expected["scenarioSequence"]!.AsArray().Select(node => node!.GetValue<string>()).ToArray();
        if (!actualSequence.SequenceEqual(expectedSequence)) findings.Add("SCENARIO_SEQUENCE_MISMATCH");
        var observations = result["observations"]!.AsArray();
        foreach (var execution in result["executions"]!.AsArray())
        {
            var executionId = execution!["executionId"]!.GetValue<string>();
            if (observations.Count(node => node!["ExecutionId"]!.GetValue<string>() == executionId) != 5)
                findings.Add($"EXECUTION_LINEAGE_GAP:{executionId}");
        }
        foreach (var assertionNode in expected["outcomeAssertions"]?.AsArray() ?? [])
        {
            var assertion = assertionNode!.AsObject();
            var actual = AtPath(result["outcome"], assertion["path"]!.GetValue<string>());
            var value = assertion["value"];
            var operation = assertion["operator"]!.GetValue<string>();
            var matches = operation switch
            {
                "equals" => JsonNode.DeepEquals(actual, value),
                "contains" => Contains(actual, value),
                "not-contains" => !Contains(actual, value),
                _ => false
            };
            if (!matches) findings.Add($"OUTCOME_ASSERTION_FAILED:{assertion["path"]!.GetValue<string>()}");
        }
        return findings;
    }

    private static JsonNode? AtPath(JsonNode? source, string path) =>
        path.Split('.', StringSplitOptions.RemoveEmptyEntries)
            .Aggregate(source, (current, segment) =>
                current is JsonArray array && int.TryParse(segment, out var index) ? index >= 0 && index < array.Count ? array[index] : null : current?[segment]);

    private static bool Contains(JsonNode? actual, JsonNode? expected) => actual switch
    {
        JsonArray array => array.Any(item => JsonNode.DeepEquals(item, expected)),
        JsonValue scalar when scalar.TryGetValue<string>(out var text) =>
            text.Contains(expected?.GetValue<string>() ?? "", StringComparison.Ordinal),
        _ => false
    };

    private sealed record ConsumerApplication(JsonObject Capability, JsonObject Query, JsonObject Fixtures, string RootDirectory);

    private sealed class PassthroughContractValidator : IContractValidator
    {
        public ValueTask<object?> AdmitAsync(
            ContractReference contract,
            object? value,
            CancellationToken cancellationToken = default)
        {
            cancellationToken.ThrowIfCancellationRequested();
            return ValueTask.FromResult(value);
        }
    }

    private sealed class CompositeExecutionHandler(IReadOnlyList<IExecutionHandler> handlers) : IExecutionHandler
    {
        public async ValueTask<object?> InvokeAsync(object? admittedInput, CancellationToken cancellationToken = default)
        {
            object? outcome = admittedInput;
            foreach (var handler in handlers) outcome = await handler.InvokeAsync(outcome, cancellationToken);
            return outcome;
        }
    }

    private sealed class AuthorityPortHandler(
        JsonObject binding,
        JsonNode rootInput,
        string rootExecutionId,
        string rootDirectory) : IExecutionHandler
    {
        public ValueTask<object?> InvokeAsync(object? admittedInput, CancellationToken cancellationToken = default)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var capability = binding["platformCapabilityId"]!.GetValue<string>();
            var input = ToNode(admittedInput);
            if (capability == "sda-declarative-value-port.v1")
                return ValueTask.FromResult<object?>(binding["configuration"]!["outcome"]?.DeepClone());
            if (capability == "sda-authority-transformation-port.v1")
                return ValueTask.FromResult<object?>(new SemanticTransformationEngine().Transform(
                    binding["configuration"]!["expression"]!.AsObject(), input, rootInput));
            if (capability == "sda-filesystem-artifact-store.v1")
            {
                var configuration = binding["configuration"]!.AsObject();
                var content = AtPath(input, configuration["contentPath"]!.GetValue<string>())?.GetValue<string>()
                    ?? throw new InvalidOperationException("ARTIFACT_CONTENT_MISSING");
                var result = input?.DeepClone()
                    ?? throw new InvalidOperationException("ARTIFACT_INPUT_MISSING");
                var target = AtPath(result, configuration["targetPath"]!.GetValue<string>()) as JsonObject
                    ?? throw new InvalidOperationException("ARTIFACT_REFERENCE_TARGET_MISSING");
                var reference = new AtomicFilesystemArtifactStore().Store(
                    content,
                    rootDirectory,
                    configuration["directory"]!.GetValue<string>(),
                    configuration["logicalName"]!.GetValue<string>());
                target["path"] = reference.Path;
                target["sha256"] = reference.Sha256;
                target["rootExecutionId"] = rootExecutionId;
                return ValueTask.FromResult<object?>(result);
            }
            throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: '{capability}'");
        }
    }

    public sealed record ConsumerExecutionResult(
        string Disposition,
        JsonNode? Outcome,
        JsonArray Executions,
        JsonArray Observations)
    {
        public JsonObject ToJsonObject() => new()
        {
            ["disposition"] = Disposition,
            ["outcome"] = Outcome?.DeepClone(),
            ["executions"] = new JsonArray(Executions.Select(node => node?.DeepClone()).ToArray()),
            ["observations"] = new JsonArray(Observations.Select(node => node?.DeepClone()).ToArray())
        };
    }
}
