using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.InMemory;
using ScenarioKernel.Adapters.Graph;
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
        if (arguments.Length > 0 && arguments[0].StartsWith("--fixture=", StringComparison.Ordinal))
        {
            var fixtureId = arguments[0]["--fixture=".Length..];
            var fixture = application.Fixtures["fixtures"]!.AsArray()
                .Select(node => node!.AsObject())
                .SingleOrDefault(node => node["fixtureId"]!.GetValue<string>() == fixtureId)
                ?? throw new InvalidOperationException($"UNKNOWN_PROJECTED_FIXTURE: '{fixtureId}'.");
            var fixtureResult = await ExecuteFixtureAsync(application, fixture, cancellationToken);
            Console.WriteLine(fixtureResult.ToJsonObject().ToJsonString());
            return fixtureResult.Disposition == fixture["expected"]!["disposition"]!.GetValue<string>() ? 0 : 1;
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
        var catalog = application.Query?["inspectableQueryCatalog"] as JsonObject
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
        if (binding["bindingType"]?.GetValue<string>() == "projected-consumer-application-binding.v3")
            return new ConsumerApplication(
                null, null, ReadReference("executionPlan"), ReadReference("fixtures"),
                ReadReference("mechanicalSterility"), directory);
        return new ConsumerApplication(
            ReadReference("capability"), ReadReference("query"), null,
            ReadReference("fixtures"), null, directory);
    }

    private static JsonObject ReadObject(string path) =>
        JsonNode.Parse(File.ReadAllText(path)) as JsonObject
        ?? throw new InvalidOperationException($"Authority document '{path}' is not an object.");

    private static async Task<ConsumerExecutionResult> ExecuteApplicationAsync(
        ConsumerApplication application,
        JsonNode input,
        CancellationToken cancellationToken,
        JsonObject? portOutcomeOverrides = null,
        JsonObject? graphOutcomeOverrides = null,
        JsonObject? graphOutcomeCatalog = null)
    {
        if (application.Plan is not null)
            return await ExecuteGraphApplicationAsync(
                application, input, cancellationToken, portOutcomeOverrides, graphOutcomeOverrides, graphOutcomeCatalog);
        var graph = application.Query!["authorityGraph"]!.AsObject();
        using var schemas = graph["contractAuthorities"] is null ? null : CreateSchemaRegistry(graph);
        IContractValidator validator = schemas is null
            ? new PassthroughContractValidator()
            : new JsonSchemaContractValidator(schemas);
        var observer = new InMemoryExecutionObserver();
        var rootInput = input.DeepClone();
        var rootExecutionId = $"{application.Capability!["capabilityId"]!.GetValue<string>()}.execution";
        var scenarios = graph["scenarios"]!.AsArray()
            .Select(node => ParseScenario(node!.AsObject()))
            .ToDictionary(scenario => scenario.ScenarioId, StringComparer.Ordinal);
        var context = new ExecutionContext { RootExecutionId = rootExecutionId };
        var runner = new ScenarioCompositionRunner(scenarios, rootExecutionId, context);
        var ports = CreatePortHandlers(graph, rootInput, rootExecutionId, application.RootDirectory, portOutcomeOverrides);
        var authorities = CreateExecutionAuthorities(graph, ports, runner);
        var kernel = new global::ScenarioKernel.ScenarioKernel(
            validator,
            new InMemoryExecutionAuthorityResolver(authorities),
            new InMemorySemanticExecutor(),
            new global::ScenarioKernel.DispositionResolver(),
            observer);
        runner.AttachKernel(kernel);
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
            context.ExecutionId = executionId;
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

    private static async Task<ConsumerExecutionResult> ExecuteGraphApplicationAsync(
        ConsumerApplication application,
        JsonNode input,
        CancellationToken cancellationToken,
        JsonObject? portOutcomeOverrides,
        JsonObject? graphOutcomeOverrides,
        JsonObject? graphOutcomeCatalog)
    {
        var plan = application.Plan!;
        var graph = plan["canonicalGraph"]!.AsObject();
        var overlay = plan["realizationOverlay"]!.AsObject();
        var terminalScenarios = FixtureTerminalCells(graph);
        var cells = graph["cells"]!.AsArray().Select(node => node!.AsObject())
            .ToDictionary(node => node["cellId"]!.GetValue<string>(), StringComparer.Ordinal);
        var scenarioOccurrences = new Dictionary<string, int>(StringComparer.Ordinal);
        var collectionOccurrences = new Dictionary<string, int>(StringComparer.Ordinal);

        var governedEffectContext = new GovernedEffectContext();
        var platformEffectProvider = SemanticExecutionGraphEffectProvider.CreatePlatformEffectProvider(
            (mechanicId, configuration, effectInput, effectContext, host, token) =>
                GovernedEffectPorts.DispatchAsync(
                    mechanicId, configuration, effectInput, effectContext, host, token, governedEffectContext));

        async ValueTask<GraphProviderOutcome> Provider(JsonNode? admittedInput, GraphExecutionContext context, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            terminalScenarios.TryGetValue(context.CellId, out var scenarioId);
            var semanticAddress = cells[context.CellId]["semanticAddress"]?.GetValue<string>() ?? "";
            var portId = context.Configuration?["kind"]?.GetValue<string>() == "invoke-port" &&
                         context.Configuration?["portId"] is JsonValue configuredPortId
                ? configuredPortId.GetValue<string>()
                : semanticAddress.Split("#/", StringSplitOptions.None)[0];
            JsonNode? declared = scenarioId is not null ? graphOutcomeOverrides?[scenarioId] : null;
            if (declared is null && portOutcomeOverrides?[portId] is JsonObject portCarrier)
                declared = portCarrier["output"] is JsonNode portOutput
                    ? new JsonObject { ["outcomeValue"] = portOutput.DeepClone() }
                    : portCarrier["status"] is null ? new JsonObject { ["outcomeValue"] = portCarrier.DeepClone() } : null;
            if (declared is not null)
            {
                var occurrence = scenarioOccurrences.GetValueOrDefault(scenarioId ?? "");
                scenarioOccurrences[scenarioId ?? ""] = occurrence + 1;
                var selected = declared is JsonArray declaredArray
                    ? declaredArray[Math.Min(occurrence, declaredArray.Count - 1)] as JsonObject
                    : declared as JsonObject;
                if (selected is null) throw new InvalidOperationException($"FIXTURE_GRAPH_OUTCOME_INVALID: '{scenarioId}'.");
                JsonNode? referencedValue = null;
                if (selected["outcomeRef"] is JsonValue outcomeReferenceValue)
                {
                    var outcomeReference = outcomeReferenceValue.GetValue<string>();
                    referencedValue = graphOutcomeCatalog?[outcomeReference];
                    if (referencedValue is null)
                        throw new InvalidOperationException($"FIXTURE_GRAPH_OUTCOME_REFERENCE_MISSING: '{outcomeReference}'.");
                }
                JsonNode? value = ResolveFixtureGraphValue(
                    selected["outcomeValue"] ?? referencedValue ?? input, graphOutcomeCatalog ?? new JsonObject());
                if (selected["outcomeValue"] is null && value is JsonObject objectValue && selected["outcomeVariant"] is JsonValue variant)
                    objectValue["outcomeVariant"] = variant.DeepClone();
                return new GraphProviderOutcome(
                    value,
                    selected["outcomeVariant"]?.GetValue<string>(),
                    selected["disposition"]?.GetValue<string>() ?? "completed");
            }
            var declaredMechanicId = (context.Configuration?["binding"] as JsonObject)?["platformCapabilityId"]?.GetValue<string>();
            if (declaredMechanicId is not null && GovernedEffectPorts.IsEffectPort(declaredMechanicId))
                return await platformEffectProvider(admittedInput, context, token);
            JsonObject? expression = context.Configuration;
            if (context.Configuration?["binding"]?["configuration"]?["expression"] is JsonObject nestedExpression)
                expression = nestedExpression;
            if (expression?["op"] is JsonValue operationValue)
            {
                try
                {
                    var transformationInput = context.DecompositionInput ?? admittedInput;
                    var outcome = new SemanticTransformationEngine().Transform(expression, transformationInput, context.RootInput ?? input);
                    var operation = operationValue.GetValue<string>();
                    if (outcome is null)
                    {
                        // Absence is one value, as the mechanic provider rules it: a null,
                        // declared or an absent path, is the cell's outcome, so a port whose
                        // evaluation is null answers null, not its input. Only a literal or let
                        // whose operand is absent entirely is the lexical-binding refusal
                        // (conformance/suites/consumer-graph-execution.v1.json).
                        if ((operation is "literal" or "let") && !expression.ContainsKey("value"))
                            throw new InvalidOperationException("LEXICAL_BINDING_NOT_AVAILABLE_AT_CELL_ALTITUDE");
                        return new GraphProviderOutcome(null, "VALUE");
                    }
                    if (new[] { "map", "flat-map", "filter", "find", "some", "every" }.Contains(operation, StringComparer.Ordinal))
                    {
                        var occurrence = collectionOccurrences.GetValueOrDefault(context.CellId);
                        collectionOccurrences[context.CellId] = occurrence + 1;
                        var source = expression["from"] is JsonObject from
                            ? new SemanticTransformationEngine().Transform(from, transformationInput, context.RootInput ?? input) as JsonArray : null;
                        return new GraphProviderOutcome(outcome, occurrence < (source?.Count ?? 0) ? "CONTINUE" : "STOP");
                    }
                    return new GraphProviderOutcome(outcome);
                }
                catch (SemanticTransformationRefusalException refusal) when (refusal.Declared && !ReferenceEquals(expression, context.Configuration))
                {
                    // A declared refuse that a port's expression reaches fails the port's
                    // cell with the refusal's code. A mechanic cell of its decomposition
                    // is configured with one node and evaluates it apart from its enclosing
                    // bindings, so a refuse it reaches answers its input below
                    // (conformance/suites/consumer-graph-execution.v1.json).
                    throw;
                }
                catch (InvalidOperationException)
                {
                    return new GraphProviderOutcome(admittedInput?.DeepClone(), "VALUE");
                }
            }
            return new GraphProviderOutcome(admittedInput?.DeepClone());
        }

        var providers = overlay["providerBindings"]!.AsArray()
            .Select(node => node!["providerProfileId"]!.GetValue<string>()).Distinct(StringComparer.Ordinal)
            .ToDictionary(profileId => profileId, _ => (GraphProvider)Provider, StringComparer.Ordinal);
        var bindingAuthorities = plan["bindingAuthorities"]!.AsArray()
            .Select(node => node!.AsObject())
            .ToDictionary(node => node["id"]!.GetValue<string>(), StringComparer.Ordinal);
        ValueTask<JsonNode?> ProjectBinding(string bindingAuthorityId, JsonNode? edgeInput, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            if (!bindingAuthorities.TryGetValue(bindingAuthorityId, out var authority))
                throw new InvalidOperationException($"EDGE_BINDING_AUTHORITY_MISSING: '{bindingAuthorityId}'");
            var expression = authority["binding"]?["configuration"]?["expression"] as JsonObject
                ?? throw new InvalidOperationException($"EDGE_BINDING_REALIZATION_MISSING: '{bindingAuthorityId}'");
            try
            {
                return ValueTask.FromResult(new SemanticTransformationEngine().Transform(expression, edgeInput, input));
            }
            catch (Exception error)
            {
                throw new InvalidOperationException($"EDGE_BINDING_EXECUTION_FAILED: '{bindingAuthorityId}': {error.Message}", error);
            }
        }
        using var contractAdmission = new SemanticContractCatalogAdmission(plan["contractCatalog"]!.AsObject());
        var graphResult = await new SemanticExecutionGraphScheduler(plan, providers, ProjectBinding, contractAdmission.AdmitsAsync)
            .ExecuteAsync(input.DeepClone(), cancellationToken: cancellationToken);
        var executions = new JsonArray();
        foreach (var testimony in graphResult["cellTestimony"]!.AsArray().Select(node => node!.AsObject()))
        {
            var cellId = testimony["cellId"]!.GetValue<string>();
            if (cells[cellId]["altitude"]!.GetValue<string>() != "scenario") continue;
            executions.Add(new JsonObject
            {
                ["executionId"] = testimony["cellExecutionId"]!.DeepClone(),
                ["rootExecutionId"] = $"execution:{graph["graphId"]!.GetValue<string>()}",
                ["parentExecutionId"] = null,
                ["scenarioId"] = ScenarioIdForCell(graph, cellId),
                ["disposition"] = testimony["disposition"]!.DeepClone(),
                ["outcome"] = null
            });
        }
        var graphDisposition = graphResult["disposition"]!.GetValue<string>();
        return new ConsumerExecutionResult(
            graphDisposition == "completed" ? "terminated" : graphDisposition,
            graphResult["outcome"]?.DeepClone(), executions, new JsonArray(), graphResult);
    }

    private static Dictionary<string, string> FixtureTerminalCells(JsonObject graph)
    {
        var decompositions = graph["decompositions"]!.AsArray().Select(node => node!.AsObject())
            .ToDictionary(node => node["parentCellId"]!.GetValue<string>(), StringComparer.Ordinal);
        var result = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var cell in graph["cells"]!.AsArray().Select(node => node!.AsObject())
                     .Where(node => node["altitude"]!.GetValue<string>() == "scenario"))
        {
            var cursor = cell["cellId"]!.GetValue<string>();
            if (decompositions.TryGetValue(cursor, out var decomposition))
                cursor = decomposition["exitCellIds"]!.AsArray().Last()!.GetValue<string>();
            result[cursor] = ScenarioIdForCell(graph, cell["cellId"]!.GetValue<string>())!;
        }
        return result;
    }

    private static string? ScenarioIdForCell(JsonObject graph, string cellId)
    {
        var cells = graph["cells"]!.AsArray().Select(node => node!.AsObject())
            .ToDictionary(node => node["cellId"]!.GetValue<string>(), StringComparer.Ordinal);
        JsonObject? cell = cells.GetValueOrDefault(cellId);
        while (cell is not null && cell["altitude"]!.GetValue<string>() != "scenario")
        {
            var parent = cell["parentCellId"]?.GetValue<string>();
            cell = parent is null ? null : cells.GetValueOrDefault(parent);
        }
        return cell?["semanticAddress"]?.GetValue<string>().Split("/scenario/", StringSplitOptions.None).Last();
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
        string rootDirectory,
        JsonObject? portOutcomeOverrides)
    {
        var bindings = graph["interfaceAuthority"]!["portBindings"]!.AsArray();
        return bindings.ToDictionary(
            node => node!["portId"]!.GetValue<string>(),
            node => (IExecutionHandler)new AuthorityPortHandler(node!.AsObject(), rootInput, rootExecutionId, rootDirectory, portOutcomeOverrides),
            StringComparer.Ordinal);
    }

    private static IEnumerable<ExecutionAuthority> CreateExecutionAuthorities(
        JsonObject graph,
        IReadOnlyDictionary<string, IExecutionHandler> ports,
        ScenarioCompositionRunner runner) =>
        graph["executionAuthorities"]!.AsArray().Select(node =>
        {
            var authority = node!.AsObject();
            var handlers = authority["operations"]!.AsArray().Select(operation =>
            {
                if (string.Equals(operation!["kind"]?.GetValue<string>(), "invoke-scenario", StringComparison.Ordinal))
                    return (IExecutionHandler)new ScenarioInvocationHandler(operation["scenarioId"]!.GetValue<string>(), runner);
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
            new JsonArray(observations.Select(observation => JsonSerializer.SerializeToNode(observation)).ToArray()),
            null);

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
            var result = await ExecuteFixtureAsync(application, fixture, cancellationToken);
            var expected = fixture["expected"]!.AsObject();
            var findings = EvaluateFixture(result.ToJsonObject(), expected, application.Plan is not null);
            if (findings.Count > 0) admitted = false;
            results.Add(new JsonObject
            {
                ["fixtureId"] = fixture["fixtureId"]!.GetValue<string>(),
                ["disposition"] = findings.Count == 0 ? "PASS" : "FAIL",
                ["actualDisposition"] = result.Disposition,
                ["actualScenarioSequence"] = new JsonArray(result.Executions.Select(node => JsonValue.Create(node?["scenarioId"]?.GetValue<string>())).ToArray()),
                ["actualOutcome"] = result.Outcome?.DeepClone(),
                ["findings"] = findings
            });
        }
        var resolution = application.Query?["mechanicResolution"]?["disposition"]?.GetValue<string>() ?? "RESOLVED";
        var origin = application.Query?["executableOrigin"]?["disposition"]?.GetValue<string>() ?? "PROJECTED_ONLY";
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

    private static Task<ConsumerExecutionResult> ExecuteFixtureAsync(
        ConsumerApplication application,
        JsonObject fixture,
        CancellationToken cancellationToken)
    {
        var fixtureCatalog = MergeObjects(
            application.Fixtures["graphOutcomeCatalog"] as JsonObject,
            fixture["graphOutcomeCatalog"] as JsonObject);
        var portOutcomes = MergeObjects(
            application.Fixtures["portOutcomes"] as JsonObject,
            fixture["portOutcomes"] as JsonObject);
        return ExecuteApplicationAsync(
            application,
            ResolveFixtureGraphValue(fixture["input"]!, fixtureCatalog),
            cancellationToken,
            portOutcomes,
            fixture["graphOutcomes"] as JsonObject,
            fixtureCatalog);
    }

    private static JsonObject MergeObjects(JsonObject? baseValue, JsonObject? overrideValue)
    {
        var result = new JsonObject();
        foreach (var property in baseValue ?? new JsonObject())
            result[property.Key] = property.Value?.DeepClone();
        foreach (var property in overrideValue ?? new JsonObject())
            result[property.Key] = property.Value?.DeepClone();
        return result;
    }

    private static JsonNode ResolveFixtureGraphValue(
        JsonNode value,
        JsonObject catalog,
        IReadOnlyList<string>? stack = null)
    {
        if (value is JsonArray array)
            return new JsonArray(array.Select(item => item is null ? null : ResolveFixtureGraphValue(item, catalog, stack)).ToArray());
        if (value is not JsonObject source) return value.DeepClone();
        if (source.Count == 1 && source["$fixtureRef"] is JsonValue referenceValue)
        {
            var reference = referenceValue.GetValue<string>();
            if (catalog[reference] is not JsonNode referenced)
                throw new InvalidOperationException($"FIXTURE_GRAPH_OUTCOME_REFERENCE_MISSING: '{reference}'.");
            var chain = stack ?? Array.Empty<string>();
            if (chain.Contains(reference, StringComparer.Ordinal))
                throw new InvalidOperationException(
                    $"FIXTURE_GRAPH_OUTCOME_REFERENCE_CYCLE: '{string.Join(" -> ", chain.Append(reference))}'.");
            return ResolveFixtureGraphValue(referenced, catalog, chain.Append(reference).ToArray());
        }
        var result = new JsonObject();
        foreach (var property in source)
            result[property.Key] = property.Value is null
                ? null
                : ResolveFixtureGraphValue(property.Value, catalog, stack);
        return result;
    }

    private static JsonArray EvaluateFixture(JsonObject result, JsonObject expected, bool graphNative)
    {
        var findings = new JsonArray();
        if (result["disposition"]!.GetValue<string>() != expected["disposition"]!.GetValue<string>())
            findings.Add("DISPOSITION_MISMATCH");
        var actualSequence = result["executions"]!.AsArray().Select(node => node!["scenarioId"]!.GetValue<string>()).ToArray();
        var expectedSequence = expected["scenarioSequence"]!.AsArray().Select(node => node!.GetValue<string>()).ToArray();
        var graphSequenceMatches = graphNative && expectedSequence.Length == 1 && actualSequence.FirstOrDefault() == expectedSequence[0];
        if (!graphSequenceMatches && !actualSequence.SequenceEqual(expectedSequence)) findings.Add("SCENARIO_SEQUENCE_MISMATCH");
        var observations = result["observations"]!.AsArray();
        foreach (var execution in graphNative ? new JsonArray() : result["executions"]!.AsArray())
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

    private sealed record ConsumerApplication(
        JsonObject? Capability,
        JsonObject? Query,
        JsonObject? Plan,
        JsonObject Fixtures,
        JsonObject? MechanicalSterility,
        string RootDirectory);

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
        string rootDirectory,
        JsonObject? portOutcomeOverrides) : IExecutionHandler
    {
        public ValueTask<object?> InvokeAsync(object? admittedInput, CancellationToken cancellationToken = default)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var portId = binding["portId"]!.GetValue<string>();
            if (portOutcomeOverrides is not null &&
                portOutcomeOverrides.TryGetPropertyValue(portId, out var overrideNode) &&
                overrideNode is JsonObject declared)
            {
                JsonNode carrier = declared;
                if (declared["byCarrierType"] is JsonObject byCarrierType)
                {
                    var carrierType = (ToNode(admittedInput) as JsonObject)?["carrierType"]?.GetValue<string>() ?? "";
                    if (byCarrierType[carrierType] is JsonNode byType) carrier = byType;
                }
                if (carrier["status"]?.GetValue<string>() == "FAILURE")
                    throw new InvalidOperationException(carrier["error"]?["code"]?.GetValue<string>() ?? $"FIXTURE_PORT_FAILURE: '{portId}'.");
                if (carrier["output"] is JsonNode output)
                    return ValueTask.FromResult<object?>(output.DeepClone());
                if (carrier["status"] is null)
                    return ValueTask.FromResult<object?>(carrier.DeepClone());
                throw new InvalidOperationException($"FIXTURE_PORT_OUTPUT_MISSING: '{portId}'.");
            }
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

    private sealed class ExecutionContext
    {
        public string RootExecutionId { get; init; } = "";
        public string ExecutionId { get; set; } = "";
    }

    private sealed class ScenarioCompositionRunner(
        IReadOnlyDictionary<string, Scenario> scenarios,
        string rootExecutionId,
        ExecutionContext context)
    {
        private global::ScenarioKernel.ScenarioKernel? _kernel;

        public void AttachKernel(global::ScenarioKernel.ScenarioKernel kernel) => _kernel = kernel;

        public async ValueTask<JsonNode?> InvokeScenarioAsync(
            string scenarioId,
            JsonNode input,
            CancellationToken cancellationToken)
        {
            if (_kernel is null) throw new InvalidOperationException("Scenario composition kernel is not attached.");
            if (!scenarios.TryGetValue(scenarioId, out var scenario))
                throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: composed scenario '{scenarioId}' is not declared.");
            var parentExecutionId = context.ExecutionId;
            var nestedExecutionId = $"{rootExecutionId}.{scenarioId}";
            var previous = context.ExecutionId;
            context.ExecutionId = nestedExecutionId;
            try
            {
                var nested = await _kernel.ExecuteAsync(
                    scenario, nestedExecutionId, rootExecutionId, input, parentExecutionId, cancellationToken);
                if (nested.Disposition is "failed" or "rejected")
                    throw new InvalidOperationException($"CONSUMER_EXECUTION_PLAN_NESTED_{nested.Disposition.ToUpperInvariant()}");
                return ToNode(nested.Outcome);
            }
            finally
            {
                context.ExecutionId = previous;
            }
        }
    }

    private sealed class ScenarioInvocationHandler(string scenarioId, ScenarioCompositionRunner runner) : IExecutionHandler
    {
        public async ValueTask<object?> InvokeAsync(object? admittedInput, CancellationToken cancellationToken = default)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var input = ToNode(admittedInput)
                ?? throw new InvalidOperationException("Composed scenario input is absent.");
            return await runner.InvokeScenarioAsync(scenarioId, input, cancellationToken);
        }
    }

    public sealed record ConsumerExecutionResult(
        string Disposition,
        JsonNode? Outcome,
        JsonArray Executions,
        JsonArray Observations,
        JsonObject? GraphExecution)
    {
        public JsonObject ToJsonObject() => new()
        {
            ["disposition"] = Disposition,
            ["outcome"] = Outcome?.DeepClone(),
            ["executions"] = new JsonArray(Executions.Select(node => node?.DeepClone()).ToArray()),
            ["observations"] = new JsonArray(Observations.Select(node => node?.DeepClone()).ToArray()),
            ["graphExecution"] = GraphExecution?.DeepClone()
        };
    }
}
