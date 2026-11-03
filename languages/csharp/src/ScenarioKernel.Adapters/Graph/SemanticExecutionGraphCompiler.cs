using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using static ScenarioKernel.Adapters.Graph.SemanticExecutionGraphCompiler;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// Target-native compiler for sda-semantic-execution-graph.v1 and v2. Faithful
/// port of the Node semantic-execution-graph compiler, its transformation
/// compiler, normalizer and admission validator. Canonical graph digits are
/// compared across targets, so ordering and digest normalization must reproduce
/// Node. The v2 path copies the declared dispatch, budget and feature authority;
/// v1 output bytes are unchanged.
/// </summary>
public sealed class SemanticExecutionGraphCompiler
{
    private readonly SemanticTransformationGraphCompiler transformationCompiler = new();
    private readonly SemanticExecutionGraphValidator validator = new();

    // The declared sources members are exactly the members the compiler reads.
    // The authority digest is a function of these alone: hashing the whole
    // `sources` object would let a member attached beside the graph (the
    // invocation `input` the command carrier threads through,
    // InvocationBoot.cs:130) or any future emitter's bookkeeping change
    // authority identity.
    private static readonly string[] AuthoritySourceMembers = new[]
    {
        "scenarios", "transitions", "executionAuthorities", "interfaceAuthority",
        "semanticTransformations", "scenarioOutcomes", "edgeGroups", "recurrenceAuthorities",
        "graphType", "dispatchAuthorities", "executionBudget", "requiredExecutionFeatures",
        "readyArbitration", "sourceRefs", "eventPorts", "mechanicRegistry"
    };

    private static JsonObject DeclaredAuthoritySources(JsonObject sources)
    {
        var capability = (JsonObject)sources["capability"]!;
        var declared = new JsonObject
        {
            ["capability"] = new JsonObject
            {
                ["capabilityId"] = capability["capabilityId"]?.DeepClone(),
                ["rootScenarioId"] = capability["rootScenarioId"]?.DeepClone()
            }
        };
        foreach (var member in AuthoritySourceMembers)
            if (sources[member] is not null) declared[member] = sources[member]!.DeepClone();
        return declared;
    }

    public JsonObject Compile(JsonObject sources)
    {
        var capability = Obj(sources["capability"], "CAPABILITY");
        var capabilityId = Text(capability, "capabilityId", "CAPABILITY_ID");
        var rootScenarioId = Text(capability, "rootScenarioId", "ROOT_SCENARIO_ID");
        var authorityDigest = sources["authorityDigest"] is JsonValue digestValue
            ? digestValue.GetValue<string>() : GraphCanonical.Sha256(DeclaredAuthoritySources(sources));
        var cells = new List<JsonObject>();
        var edges = new List<JsonObject>();
        var edgeGroups = new List<JsonObject>();
        var decompositions = new List<JsonObject>();
        var recurrenceAuthorities = new List<JsonObject>();
        var requiredProviderSlots = new List<JsonObject>();
        var sourceMap = new JsonObject();
        var pendingInvocations = new List<(string OperationCellId, string TargetScenarioId, string Pointer)>();
        var declaredVariants = new Dictionary<string, (JsonArray Variants, JsonObject? Classifications)>(StringComparer.Ordinal);
        foreach (var declared in (sources["scenarioOutcomes"] as JsonArray) ?? new JsonArray())
        {
            var item = Obj(declared, "SCENARIO_OUTCOME");
            declaredVariants[Text(item, "scenarioId", "SCENARIO_OUTCOME_SCENARIO_ID")] =
                DeclaredOutcomeVariants(item["variants"], "SCENARIO_OUTCOME_VARIANTS");
        }
        var scenarios = new List<JsonObject>();
        foreach (var item in (sources["scenarios"] as JsonArray) ?? new JsonArray()) scenarios.Add(Obj(item, "SCENARIO"));
        var authorityByScenario = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var item in (sources["executionAuthorities"] as JsonArray) ?? new JsonArray())
        {
            var authority = Obj(item, "EXECUTION_AUTHORITY");
            authorityByScenario[Text(authority, "owningScenarioId", "OWNING_SCENARIO_ID")] = authority;
        }
        var interfaceAuthority = Obj(sources["interfaceAuthority"], "INTERFACE_AUTHORITY");
        var bindings = new List<JsonObject>();
        foreach (var item in (interfaceAuthority["portBindings"] as JsonArray) ?? new JsonArray()) bindings.Add(Obj(item, "PORT_BINDING"));
        var bindingByPort = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var binding in bindings) bindingByPort[Text(binding, "portId", "PORT_ID")] = binding;
        var transformationById = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var item in (sources["semanticTransformations"] as JsonArray) ?? new JsonArray())
        {
            var transformation = Obj(item, "TRANSFORMATION");
            transformationById[Text(transformation, "id", "TRANSFORMATION_ID")] = transformation;
        }
        var transitions = new List<JsonObject>();
        foreach (var item in (sources["transitions"] as JsonArray) ?? new JsonArray()) transitions.Add(Obj(item, "TRANSITION"));
        var declaredEventPorts = new List<JsonObject>();
        foreach (var item in (sources["eventPorts"] as JsonArray) ?? new JsonArray()) declaredEventPorts.Add(Obj(item, "EVENT_PORT"));
        if (sources["mechanicRegistry"] is JsonObject mechanicRegistry)
            foreach (var item in (mechanicRegistry["eventPorts"] as JsonArray) ?? new JsonArray()) declaredEventPorts.Add(Obj(item, "EVENT_PORT"));
        var effectPortIds = new HashSet<string>(StringComparer.Ordinal)
        {
            "sda-external-credential-reference-binding-port.v1",
            "sda-governed-http-exchange-port.v1",
            "sda-governed-filesystem-output-port.v1",
            "sda-credential-vault-port.v1"
        };
        foreach (var entry in declaredEventPorts)
            if (OptionalText(entry["invocation"]) == "effects")
                effectPortIds.Add(Text(entry, "platformCapabilityId", "EVENT_PORT_ID"));
        var joinTargetScenarioIds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var transition in transitions)
        {
            if (OptionalText(transition["topologyKind"]) != "join") continue;
            joinTargetScenarioIds.Add(Text(Obj(transition["to"], "TRANSITION_TO"), "scenarioId", "TO_SCENARIO_ID"));
        }
        for (var scenarioIndex = 0; scenarioIndex < scenarios.Count; scenarioIndex++)
        {
            var scenario = scenarios[scenarioIndex];
            var scenarioId = Text(scenario, "scenarioId", "SCENARIO_ID");
            var scenarioInput = Obj(scenario["input"], "SCENARIO_INPUT");
            var inputContract = Obj(scenarioInput["contract"], "INPUT_CONTRACT");
            var eventValue = Obj(scenario["event"], "SCENARIO_EVENT");
            var outcome = Obj(scenario["outcome"], "SCENARIO_OUTCOME");
            var outcomeContract = Obj(outcome["contract"], "OUTCOME_CONTRACT");
            if (!authorityByScenario.TryGetValue(scenarioId, out var authority))
                throw new InvalidOperationException($"GRAPH_COMPILER_MISSING_EXECUTION_AUTHORITY: '{scenarioId}'.");
            var scenarioCellId = $"cell:scenario:{scenarioId}";
            var scenarioPointer = $"scenarios#/{scenarioIndex}";
            var scenarioInputObject = new JsonObject
            {
                ["portId"] = $"{scenarioCellId}:input",
                ["contractId"] = Text(inputContract, "contractId", "INPUT_CONTRACT_ID")
            };
            if (joinTargetScenarioIds.Contains(scenarioId)) scenarioInputObject["cardinality"] = "named-product";
            (JsonArray Variants, JsonObject? Classifications) declaredScenarioOutcome = declaredVariants.TryGetValue(scenarioId, out var declared)
                ? declared
                : (new JsonArray(outcome["terminal"] is JsonValue terminal && terminal.GetValue<bool>() ? "TERMINAL" : "SUCCESS"), null);
            var scenarioCell = new JsonObject
            {
                ["cellId"] = scenarioCellId,
                ["semanticAddress"] = $"{capabilityId}/scenario/{scenarioId}",
                ["altitude"] = "scenario",
                ["parentCellId"] = null,
                ["input"] = scenarioInputObject,
                ["execution"] = new JsonObject
                {
                    ["kind"] = "scenario",
                    ["authorityId"] = Text(eventValue, "executionAuthorityId", "EXECUTION_AUTHORITY_ID"),
                    ["authorityDigest"] = GraphCanonical.Sha256(authority),
                    ["protocolRef"] = "cell-execution-protocol.v1"
                },
                ["outcome"] = Outcome(
                    $"{scenarioCellId}:outcome",
                    Text(outcomeContract, "contractId", "OUTCOME_CONTRACT_ID"),
                    (JsonArray)declaredScenarioOutcome.Variants.DeepClone(),
                    declaredScenarioOutcome.Classifications is null ? null : (JsonObject)declaredScenarioOutcome.Classifications.DeepClone()),
                ["sourcePointers"] = new JsonArray(scenarioPointer),
                ["sourceAuthorityDigests"] = new JsonArray(authorityDigest)
            };
            if (outcome["terminal"] is JsonValue terminalFlag && terminalFlag.GetValue<bool>()) scenarioCell["terminal"] = true;
            cells.Add(scenarioCell);
            sourceMap[scenarioCellId] = new JsonArray(scenarioPointer);
            var operations = new List<JsonObject>();
            foreach (var item in (authority["operations"] as JsonArray) ?? new JsonArray()) operations.Add(Obj(item, "EXECUTION_OPERATION"));
            var operationCellIds = new List<string>();
            for (var operationIndex = 0; operationIndex < operations.Count; operationIndex++)
            {
                var operation = operations[operationIndex];
                var operationId = OptionalText(operation["operationId"]) ?? $"{scenarioId}.operation.{operationIndex + 1}";
                var operationCellId = OptionalText(operation["cellId"]) ?? $"cell:mechanic:{operationId}";
                operationCellIds.Add(operationCellId);
                var operationPointer = $"executionAuthorities/{scenarioId}/operations/{operationIndex}";
                var kind = Text(operation, "kind", "OPERATION_KIND");
                var portId = OptionalText(operation["portId"]);
                JsonObject? binding = portId is not null && bindingByPort.TryGetValue(portId, out var found) ? found : null;
                var isForEach = kind == "for-each";
                var bodyProviderSlotId = isForEach
                    ? OptionalText(operation["bodyProviderSlotId"]) ?? $"slot:{operationCellId}:body" : null;
                var mechanicId = isForEach
                    ? Text(operation, "bodyCapabilityId", "FOR_EACH_BODY_CAPABILITY_ID")
                    : kind == "invoke-port" ? Text(binding!, "platformCapabilityId", "PLATFORM_CAPABILITY_ID") : kind;
                var providerSlotId = isForEach
                    ? bodyProviderSlotId!
                    : OptionalText(operation["providerSlotId"]) ?? $"slot:{operationCellId}";
                var operationInputContract = OptionalText(operation["inputContractId"])
                    ?? (operationIndex == 0 ? Text(inputContract, "contractId", "INPUT_CONTRACT_ID") : "semantic-value.v1");
                var operationOutcomeContract = OptionalText(operation["outcomeContractId"])
                    ?? (operationIndex == operations.Count - 1 ? Text(outcomeContract, "contractId", "OUTCOME_CONTRACT_ID") : "semantic-value.v1");
                (JsonArray Variants, JsonObject? Classifications) operationOutcome = operation.ContainsKey("outcomeVariants")
                    ? DeclaredOutcomeVariants(operation["outcomeVariants"], "OPERATION_OUTCOME_VARIANTS")
                    : (new JsonArray { "SUCCESS", "FAILURE", "CANCELLED" }, null);
                var config = binding?["configuration"] as JsonObject;
                var declaredTransformationId = config is null ? null : OptionalText(config["transformationId"]);
                transformationById.TryGetValue(declaredTransformationId ?? string.Empty, out var declaredTransformation);
                var inlineExpression = config is not null && declaredTransformation is null && config["expression"] is not null
                    ? Obj(config["expression"], "TRANSFORMATION_EXPRESSION") : null;
                var transformationId = declaredTransformationId ?? (inlineExpression is not null && portId is not null ? portId : null);
                JsonObject? transformation = declaredTransformation;
                if (transformation is null && inlineExpression is not null)
                    transformation = new JsonObject { ["id"] = transformationId, ["expression"] = inlineExpression.DeepClone() };
                var configuration = (JsonObject)operation.DeepClone();
                if (isForEach) configuration["bodyProviderSlotId"] = bodyProviderSlotId;
                else if (binding is not null)
                {
                    var cellBinding = (JsonObject)binding.DeepClone();
                    if (transformation is not null)
                    {
                        var bindingConfiguration = config is null ? new JsonObject() : (JsonObject)config.DeepClone();
                        bindingConfiguration["expression"] = Obj(transformation["expression"], "TRANSFORMATION_EXPRESSION").DeepClone();
                        cellBinding["configuration"] = bindingConfiguration;
                    }
                    configuration["binding"] = cellBinding;
                }
                var execution = new JsonObject
                {
                    ["kind"] = "mechanic",
                    ["authorityId"] = isForEach ? "operation:for-each" : $"operation:{mechanicId}",
                    ["authorityDigest"] = GraphCanonical.Sha256(operation),
                    ["protocolRef"] = "cell-execution-protocol.v1",
                    ["providerSlotId"] = providerSlotId,
                    ["configuration"] = configuration
                };
                cells.Add(new JsonObject
                {
                    ["cellId"] = operationCellId,
                    ["semanticAddress"] = $"{capabilityId}/scenario/{scenarioId}/operation/{operationId}",
                    ["altitude"] = "mechanic",
                    ["parentCellId"] = scenarioCellId,
                    ["input"] = new JsonObject { ["portId"] = $"{operationCellId}:input", ["contractId"] = operationInputContract },
                    ["execution"] = execution,
                    ["outcome"] = Outcome(
                        $"{operationCellId}:outcome",
                        operationOutcomeContract,
                        (JsonArray)operationOutcome.Variants.DeepClone(),
                        operationOutcome.Classifications is null ? null : (JsonObject)operationOutcome.Classifications.DeepClone()),
                    ["sourcePointers"] = new JsonArray(operationPointer),
                    ["sourceAuthorityDigests"] = new JsonArray(authorityDigest)
                });
                sourceMap[operationCellId] = new JsonArray(operationPointer);
                requiredProviderSlots.Add(new JsonObject
                {
                    ["slotId"] = providerSlotId,
                    ["cellId"] = operationCellId,
                    ["mechanicId"] = mechanicId,
                    ["profileConstraints"] = new JsonArray { "profile-bound" }
                });
                if (kind == "invoke-scenario")
                    pendingInvocations.Add((operationCellId, Text(operation, "scenarioId", "INVOKED_SCENARIO_ID"), operationPointer));
                if (transformation is not null)
                {
                    var root = Obj(transformation["expression"], "TRANSFORMATION_EXPRESSION");
                    var fragment = transformationCompiler.Compile(Text(transformation, "id", "TRANSFORMATION_ID"), root, operationCellId, GraphCanonical.Sha256(transformation), 10000, operationId);
                    cells.AddRange(SemanticTransformationGraphCompiler.Take((JsonArray)fragment["cells"]!).Select(node => (JsonObject)node!));
                    edges.AddRange(SemanticTransformationGraphCompiler.Take((JsonArray)fragment["edges"]!).Select(node => (JsonObject)node!));
                    edgeGroups.AddRange(SemanticTransformationGraphCompiler.Take((JsonArray)fragment["edgeGroups"]!).Select(node => (JsonObject)node!));
                    recurrenceAuthorities.AddRange(SemanticTransformationGraphCompiler.Take((JsonArray)fragment["recurrenceAuthorities"]!).Select(node => (JsonObject)node!));
                    requiredProviderSlots.AddRange(SemanticTransformationGraphCompiler.Take((JsonArray)fragment["requiredProviderSlots"]!).Select(node => (JsonObject)node!));
                    var exitCellIds = (JsonArray)fragment["exitCellIds"]!;
                    for (var index = 0; index < exitCellIds.Count; index++)
                    {
                        var exitCellId = exitCellIds[index]!.GetValue<string>();
                        edges.Add(new JsonObject
                        {
                            ["edgeId"] = $"edge:return:{exitCellId}:{operationCellId}:{index}",
                            ["kind"] = "return",
                            ["from"] = new JsonObject { ["cellId"] = exitCellId, ["portId"] = $"{exitCellId}:outcome" },
                            ["to"] = new JsonObject { ["cellId"] = operationCellId, ["portId"] = $"{operationCellId}:outcome" },
                            ["edgeContractId"] = operationOutcomeContract,
                            ["authorityDigest"] = GraphCanonical.Sha256(new JsonObject { ["operationCellId"] = operationCellId, ["exitCellId"] = exitCellId }),
                            ["sourcePointers"] = new JsonArray(operationPointer)
                        });
                    }
                    decompositions.Add(new JsonObject
                    {
                        ["parentCellId"] = operationCellId,
                        ["entryCellIds"] = ((JsonArray)fragment["entryCellIds"]!).DeepClone(),
                        ["exitCellIds"] = ((JsonArray)fragment["exitCellIds"]!).DeepClone(),
                        ["returnBindingAuthorityId"] = $"binding:return:{operationCellId}"
                    });
                }
                if (kind == "invoke-port" && binding is not null && effectPortIds.Contains(mechanicId))
                {
                    var declaredPrimitiveProfileId = config is null ? null : OptionalText(config["primitiveProfileId"]);
                    var primitiveProfileId = declaredPrimitiveProfileId ?? mechanicId;
                    var providerCellId = $"cell:provider:{operationId}";
                    var physicalCellId = $"cell:physical:{operationId}";
                    var providerAuthorityId = $"provider:{mechanicId}";
                    var physicalAuthorityId = $"physical:{primitiveProfileId}";
                    var providerCell = new JsonObject
                    {
                        ["cellId"] = providerCellId,
                        ["semanticAddress"] = $"{capabilityId}/scenario/{scenarioId}/operation/{operationId}/provider",
                        ["altitude"] = "provider",
                        ["parentCellId"] = operationCellId,
                        ["input"] = new JsonObject { ["portId"] = $"{providerCellId}:input", ["contractId"] = operationInputContract },
                        ["execution"] = new JsonObject
                        {
                            ["kind"] = "provider",
                            ["authorityId"] = providerAuthorityId,
                            ["authorityDigest"] = GraphCanonical.Sha256(new JsonObject { ["operationCellId"] = operationCellId, ["authorityId"] = providerAuthorityId }),
                            ["protocolRef"] = "cell-execution-protocol.v1",
                            ["providerSlotId"] = $"slot:{providerCellId}",
                            ["configuration"] = configuration.DeepClone()
                        },
                        ["outcome"] = Outcome(
                            $"{providerCellId}:outcome",
                            operationOutcomeContract,
                            (JsonArray)operationOutcome.Variants.DeepClone(),
                            operationOutcome.Classifications is null ? null : (JsonObject)operationOutcome.Classifications.DeepClone()),
                        ["sourcePointers"] = new JsonArray(operationPointer),
                        ["sourceAuthorityDigests"] = new JsonArray(authorityDigest)
                    };
                    var physicalExecution = new JsonObject
                    {
                        ["kind"] = "physical",
                        ["authorityId"] = physicalAuthorityId,
                        ["authorityDigest"] = GraphCanonical.Sha256(new JsonObject { ["operationCellId"] = operationCellId, ["primitiveProfileId"] = primitiveProfileId }),
                        ["protocolRef"] = "cell-execution-protocol.v1",
                        ["primitiveProfileId"] = primitiveProfileId,
                        ["providerSlotId"] = $"slot:{physicalCellId}",
                        ["configuration"] = configuration.DeepClone()
                    };
                    if (declaredPrimitiveProfileId is null) physicalExecution["observational"] = true;
                    var physicalCell = new JsonObject
                    {
                        ["cellId"] = physicalCellId,
                        ["semanticAddress"] = $"{capabilityId}/scenario/{scenarioId}/operation/{operationId}/physical",
                        ["altitude"] = "physical",
                        ["parentCellId"] = providerCellId,
                        ["input"] = new JsonObject { ["portId"] = $"{physicalCellId}:input", ["contractId"] = operationOutcomeContract },
                        ["execution"] = physicalExecution,
                        ["outcome"] = Outcome(
                            $"{physicalCellId}:outcome",
                            operationOutcomeContract,
                            (JsonArray)operationOutcome.Variants.DeepClone(),
                            operationOutcome.Classifications is null ? null : (JsonObject)operationOutcome.Classifications.DeepClone()),
                        ["sourcePointers"] = new JsonArray(operationPointer),
                        ["sourceAuthorityDigests"] = new JsonArray(authorityDigest)
                    };
                    cells.Add(providerCell);
                    cells.Add(physicalCell);
                    sourceMap[providerCellId] = new JsonArray(operationPointer);
                    sourceMap[physicalCellId] = new JsonArray(operationPointer);
                    edges.Add(Edge($"edge:descent:{operationId}", "sequence", providerCell, physicalCell,
                        GraphCanonical.Sha256(new JsonObject { ["operationCellId"] = operationCellId, ["physicalCellId"] = physicalCellId }), operationPointer));
                    edges.Add(new JsonObject
                    {
                        ["edgeId"] = $"edge:descent-return:{operationId}",
                        ["kind"] = "return",
                        ["from"] = new JsonObject { ["cellId"] = physicalCellId, ["portId"] = $"{physicalCellId}:outcome" },
                        ["to"] = new JsonObject { ["cellId"] = operationCellId, ["portId"] = $"{operationCellId}:outcome" },
                        ["edgeContractId"] = operationOutcomeContract,
                        ["authorityDigest"] = GraphCanonical.Sha256(new JsonObject { ["operationCellId"] = operationCellId, ["physicalCellId"] = physicalCellId }),
                        ["sourcePointers"] = new JsonArray(operationPointer)
                    });
                    decompositions.Add(new JsonObject
                    {
                        ["parentCellId"] = operationCellId,
                        ["entryCellIds"] = new JsonArray(providerCellId),
                        ["exitCellIds"] = new JsonArray(physicalCellId),
                        ["returnBindingAuthorityId"] = $"binding:return:{operationCellId}"
                    });
                    requiredProviderSlots.Add(new JsonObject
                    {
                        ["slotId"] = $"slot:{providerCellId}",
                        ["cellId"] = providerCellId,
                        ["mechanicId"] = mechanicId,
                        ["profileConstraints"] = new JsonArray { "profile-bound" }
                    });
                    requiredProviderSlots.Add(new JsonObject
                    {
                        ["slotId"] = $"slot:{physicalCellId}",
                        ["cellId"] = physicalCellId,
                        ["mechanicId"] = mechanicId,
                        ["profileConstraints"] = new JsonArray { "profile-bound" }
                    });
                }
            }
            if (operationCellIds.Count == 0)
                throw new InvalidOperationException($"GRAPH_COMPILER_EMPTY_EXECUTION_AUTHORITY: '{scenarioId}'.");
            for (var index = 0; index < operationCellIds.Count - 1; index++)
            {
                var fromCell = cells.First(cell => cell["cellId"]!.GetValue<string>() == operationCellIds[index]);
                var toCell = cells.First(cell => cell["cellId"]!.GetValue<string>() == operationCellIds[index + 1]);
                edges.Add(Edge($"edge:sequence:{scenarioId}:{index + 1}", "sequence", fromCell, toCell, authorityDigest, $"executionAuthorities/{scenarioId}"));
            }
            var lastCell = cells.First(cell => cell["cellId"]!.GetValue<string>() == operationCellIds[^1]);
            var scenarioCellRef = cells.First(cell => cell["cellId"]!.GetValue<string>() == scenarioCellId);
            edges.Add(new JsonObject
            {
                ["edgeId"] = $"edge:return:{scenarioId}",
                ["kind"] = "return",
                ["from"] = new JsonObject { ["cellId"] = lastCell["cellId"]!.DeepClone(), ["portId"] = lastCell["outcome"]!["portId"]!.DeepClone() },
                ["to"] = new JsonObject { ["cellId"] = scenarioCellId, ["portId"] = scenarioCellRef["outcome"]!["portId"]!.DeepClone() },
                ["edgeContractId"] = scenarioCellRef["outcome"]!["contractId"]!.DeepClone(),
                ["authorityDigest"] = authorityDigest,
                ["sourcePointers"] = new JsonArray(scenarioPointer)
            });
            decompositions.Add(new JsonObject
            {
                ["parentCellId"] = scenarioCellId,
                ["entryCellIds"] = new JsonArray(operationCellIds[0]),
                ["exitCellIds"] = new JsonArray(operationCellIds[^1]),
                ["returnBindingAuthorityId"] = $"binding:return:{scenarioId}"
            });
        }
        foreach (var (operationCellId, targetScenarioId, pointer) in pendingInvocations)
        {
            var parentCell = cells.FirstOrDefault(cell => cell["cellId"]!.GetValue<string>() == operationCellId)
                ?? throw new InvalidOperationException($"GRAPH_COMPILER_MISSING_INVOKED_SCENARIO: '{targetScenarioId}'.");
            var targetCell = cells.FirstOrDefault(cell => cell["cellId"]!.GetValue<string>() == $"cell:scenario:{targetScenarioId}")
                ?? throw new InvalidOperationException($"GRAPH_COMPILER_MISSING_INVOKED_SCENARIO: '{targetScenarioId}'.");
            var reachableScenarioIds = new HashSet<string>(StringComparer.Ordinal);
            var pendingScenarioIds = new Queue<string>();
            pendingScenarioIds.Enqueue(targetScenarioId);
            while (pendingScenarioIds.Count > 0)
            {
                var scenarioId = pendingScenarioIds.Dequeue();
                if (!reachableScenarioIds.Add(scenarioId)) continue;
                foreach (var transition in transitions)
                {
                    var fromValue = Obj(transition["from"], "TRANSITION_FROM");
                    var toValue = Obj(transition["to"], "TRANSITION_TO");
                    if (Text(fromValue, "scenarioId", "FROM_SCENARIO_ID") == scenarioId)
                        pendingScenarioIds.Enqueue(Text(toValue, "scenarioId", "TO_SCENARIO_ID"));
                }
            }
            var exitCells = scenarios
                .Where(scenario => reachableScenarioIds.Contains(Text(scenario, "scenarioId", "SCENARIO_ID"))
                    && Obj(scenario["outcome"], "SCENARIO_OUTCOME")["terminal"] is JsonValue value && value.GetValue<bool>())
                .Select(scenario => cells.FirstOrDefault(cell => cell["cellId"]!.GetValue<string>() == $"cell:scenario:{Text(scenario, "scenarioId", "SCENARIO_ID")}"))
                .Where(cell => cell is not null).Select(cell => cell!).ToList();
            if (exitCells.Count == 0) exitCells.Add(targetCell);
            foreach (var exitCell in exitCells)
            {
                var edge = new JsonObject
                {
                    ["edgeId"] = $"edge:invoke-return:{operationCellId}:{exitCell["cellId"]!.GetValue<string>()}",
                    ["kind"] = "return",
                    ["from"] = new JsonObject { ["cellId"] = exitCell["cellId"]!.DeepClone(), ["portId"] = exitCell["outcome"]!["portId"]!.DeepClone() },
                    ["to"] = new JsonObject { ["cellId"] = parentCell["cellId"]!.DeepClone(), ["portId"] = parentCell["outcome"]!["portId"]!.DeepClone() },
                    ["edgeContractId"] = parentCell["outcome"]!["contractId"]!.DeepClone(),
                    ["authorityDigest"] = GraphCanonical.Sha256(new JsonObject { ["parent"] = parentCell["cellId"]!.GetValue<string>(), ["target"] = exitCell["cellId"]!.GetValue<string>() }),
                    ["sourcePointers"] = new JsonArray(pointer)
                };
                if (exitCell["outcome"]!["contractId"]!.GetValue<string>() != parentCell["outcome"]!["contractId"]!.GetValue<string>()
                    && parentCell["outcome"]!["contractId"]!.GetValue<string>() != "semantic-value.v1")
                    edge["bindingAuthorityId"] = $"binding:invoke-return:{operationCellId}";
                edges.Add(edge);
            }
            decompositions.Add(new JsonObject
            {
                ["parentCellId"] = parentCell["cellId"]!.DeepClone(),
                ["entryCellIds"] = new JsonArray(targetCell["cellId"]!.DeepClone()),
                ["exitCellIds"] = new JsonArray(exitCells.Select(cell => cell["cellId"]!.DeepClone()).ToArray()),
                ["returnBindingAuthorityId"] = $"binding:invoke-return:{operationCellId}"
            });
        }
        for (var index = 0; index < transitions.Count; index++)
        {
            var transition = transitions[index];
            var fromValue = Obj(transition["from"], "TRANSITION_FROM");
            var toValue = Obj(transition["to"], "TRANSITION_TO");
            var fromCell = cells.FirstOrDefault(cell => cell["cellId"]!.GetValue<string>() == $"cell:scenario:{Text(fromValue, "scenarioId", "FROM_SCENARIO_ID")}")
                ?? throw new InvalidOperationException($"GRAPH_COMPILER_MISSING_TRANSITION_ENDPOINT: '{OptionalText(transition["transitionId"])}'.");
            var toCell = cells.FirstOrDefault(cell => cell["cellId"]!.GetValue<string>() == $"cell:scenario:{Text(toValue, "scenarioId", "TO_SCENARIO_ID")}")
                ?? throw new InvalidOperationException($"GRAPH_COMPILER_MISSING_TRANSITION_ENDPOINT: '{OptionalText(transition["transitionId"])}'.");
            var edge = new JsonObject
            {
                ["edgeId"] = $"edge:{Text(transition, "transitionId", "TRANSITION_ID")}",
                ["kind"] = OptionalText(transition["topologyKind"]) ?? "sequence",
                ["from"] = new JsonObject { ["cellId"] = fromCell["cellId"]!.DeepClone(), ["portId"] = fromCell["outcome"]!["portId"]!.DeepClone() },
                ["to"] = new JsonObject { ["cellId"] = toCell["cellId"]!.DeepClone(), ["portId"] = toCell["input"]!["portId"]!.DeepClone() },
                ["edgeContractId"] = Text(toValue, "contractId", "TO_CONTRACT_ID"),
                ["authorityDigest"] = GraphCanonical.Sha256(transition),
                ["sourcePointers"] = new JsonArray($"transitions#/{index}")
            };
            foreach (var key in new[] { "selectsVariant", "bindingAuthorityId", "recurrenceAuthorityId" })
            {
                var value = OptionalText(transition[key]);
                if (value is not null) edge[key] = value;
            }
            var groupId = OptionalText(transition["edgeGroupId"]);
            if (groupId is not null) edge["groupId"] = groupId;
            var joinSlotId = OptionalText(transition["joinSlotId"]);
            if (joinSlotId is not null) edge["joinSlotId"] = joinSlotId;
            edges.Add(edge);
        }
        foreach (var declared in (sources["edgeGroups"] as JsonArray) ?? new JsonArray())
            edgeGroups.Add((JsonObject)declared!.DeepClone());
        foreach (var declared in (sources["recurrenceAuthorities"] as JsonArray) ?? new JsonArray())
            recurrenceAuthorities.Add((JsonObject)declared!.DeepClone());
        var graphV2 = OptionalText(sources["graphType"]) == "sda-semantic-execution-graph.v2";
        var graphObject = new JsonObject
        {
            ["graphType"] = graphV2 ? "sda-semantic-execution-graph.v2" : "sda-semantic-execution-graph.v1",
            ["graphId"] = $"graph:{capabilityId}",
            ["graphVersion"] = "1.0.0",
            ["rootCellId"] = $"cell:scenario:{rootScenarioId}",
            ["authority"] = new JsonObject
            {
                ["capabilityId"] = capabilityId,
                ["authorityDigest"] = authorityDigest,
                ["sourceRefs"] = new JsonArray(((sources["sourceRefs"] as JsonArray) ?? new JsonArray("capability.authority.json"))
                    .Select(node => JsonValue.Create(node!.GetValue<string>())).ToArray())
            },
            // Normalize builds the graph's own copy; this object only carries
            // the compiled nodes to it.
            ["cells"] = new JsonArray(cells.Select(cell => (JsonNode)cell).ToArray()),
            ["edges"] = new JsonArray(edges.Select(edge => (JsonNode)edge).ToArray()),
            ["decompositions"] = new JsonArray(decompositions.Select(item => (JsonNode)item).ToArray()),
            ["edgeGroups"] = new JsonArray(edgeGroups.Select(item => (JsonNode)item).ToArray()),
            ["recurrenceAuthorities"] = new JsonArray(recurrenceAuthorities.Select(item => (JsonNode)item).ToArray()),
            ["requiredProviderSlots"] = new JsonArray(requiredProviderSlots.Select(item => (JsonNode)item).ToArray())
        };
        if (graphV2)
            foreach (var key in new[] { "requiredExecutionFeatures", "readyArbitration", "executionBudget", "dispatchAuthorities" })
                if (sources[key] is not null) graphObject[key] = sources[key]!.DeepClone();
        var graph = GraphCanonical.Normalize(graphObject);
        var admission = validator.Validate(graph, normalized: true);
        if (admission["disposition"]!.GetValue<string>() != "ADMITTED")
            throw new InvalidOperationException($"SEMANTIC_EXECUTION_GRAPH_REJECTED: {admission["findings"]!.ToJsonString()}");
        return new JsonObject { ["graph"] = graph, ["sourceMap"] = sourceMap };
    }

    public static string CanonicalGraphDigest(JsonObject graph) => GraphCanonical.CanonicalDigest(graph);

    internal static JsonObject Edge(string edgeId, string kind, JsonObject fromCell, JsonObject toCell, string authorityDigest, string sourcePointer)
    {
        var edge = new JsonObject
        {
            ["edgeId"] = edgeId,
            ["kind"] = kind,
            ["from"] = new JsonObject { ["cellId"] = fromCell["cellId"]!.DeepClone(), ["portId"] = fromCell["outcome"]!["portId"]!.DeepClone() },
            ["to"] = new JsonObject { ["cellId"] = toCell["cellId"]!.DeepClone(), ["portId"] = toCell["input"]!["portId"]!.DeepClone() },
            ["edgeContractId"] = toCell["input"]!["contractId"]!.DeepClone(),
            ["authorityDigest"] = authorityDigest,
            ["sourcePointers"] = new JsonArray(sourcePointer)
        };
        if (fromCell["outcome"]!["contractId"]!.GetValue<string>() != toCell["input"]!["contractId"]!.GetValue<string>())
            edge["bindingAuthorityId"] = $"binding:{edgeId}";
        return edge;
    }

    private static (JsonArray Variants, JsonObject? Classifications) DeclaredOutcomeVariants(JsonNode? values, string label)
    {
        if (values is not JsonArray declaredValues)
            throw new InvalidOperationException($"GRAPH_COMPILER_INVALID_{label}");
        var variants = new JsonArray();
        var classifications = new JsonObject();
        foreach (var value in declaredValues)
        {
            if (value is JsonValue textValue && textValue.TryGetValue<string>(out var declaredVariant))
            {
                if (declaredVariant.Length == 0) throw new InvalidOperationException($"GRAPH_COMPILER_INVALID_{label}");
                variants.Add(declaredVariant);
                continue;
            }
            var declared = Obj(value, label);
            var variantId = Text(declared, "variantId", label);
            variants.Add(variantId);
            if (!declared.ContainsKey("classification")) continue;
            var classification = declared["classification"];
            if (classification is not JsonValue classificationValue
                || !classificationValue.TryGetValue<string>(out var classificationText)
                || classificationText is not ("success" or "failure"))
                throw new InvalidOperationException($"GRAPH_COMPILER_INVALID_OUTCOME_CLASSIFICATION: '{DeclaredClassificationText(classification)}'.");
            classifications[variantId] = classificationText;
        }
        return (variants, classifications.Count > 0 ? classifications : null);
    }

    private static string DeclaredClassificationText(JsonNode? value) =>
        value is JsonValue json && json.TryGetValue<string>(out var text) ? text
            : value?.ToJsonString() ?? "null";

    private static JsonObject Outcome(string portId, string contractId, JsonArray variants, JsonObject? classifications)
    {
        var outcome = new JsonObject
        {
            ["portId"] = portId,
            ["contractId"] = contractId,
            ["variants"] = variants
        };
        if (classifications is not null) outcome["variantClassifications"] = classifications;
        return outcome;
    }

    internal static JsonObject Obj(JsonNode? value, string label) =>
        value as JsonObject ?? throw new InvalidOperationException($"GRAPH_COMPILER_INVALID_{label}");

    internal static string Text(JsonObject source, string property, string label) =>
        source[property]?.GetValue<string>() is { Length: > 0 } value
            ? value : throw new InvalidOperationException($"GRAPH_COMPILER_INVALID_{label}");

    internal static string ValueText(JsonNode? value, string label) =>
        value is JsonValue json && json.TryGetValue<string>(out var text) && text.Length > 0
            ? text : throw new InvalidOperationException($"GRAPH_COMPILER_INVALID_{label}");

    internal static string? OptionalText(JsonNode? value) =>
        value is JsonValue json && json.TryGetValue<string>(out var text) && text.Length > 0 ? text : null;
}

internal sealed class SemanticTransformationGraphCompiler
{
    private static readonly HashSet<string> ControlKeys = new(StringComparer.Ordinal) { "op", "as", "path", "separator", "template" };
    private static readonly HashSet<string> CollectionOperators = new(StringComparer.Ordinal) { "map", "flat-map", "filter", "find", "some", "every" };

    public JsonObject Compile(string transformationId, JsonObject root, string parentCellId, string? authorityDigest = null, int maximumCollectionIterations = 10000, string? scopeId = null)
    {
        var digest = authorityDigest ?? GraphCanonical.Sha256(root);
        var scope = scopeId ?? transformationId;
        return CompileNode(transformationId, root, parentCellId, "expression", digest, maximumCollectionIterations, scope);
    }

    private static JsonObject Empty() => new()
    {
        ["entryCellIds"] = new JsonArray(),
        ["exitCellIds"] = new JsonArray(),
        ["cells"] = new JsonArray(),
        ["edges"] = new JsonArray(),
        ["edgeGroups"] = new JsonArray(),
        ["recurrenceAuthorities"] = new JsonArray(),
        ["requiredProviderSlots"] = new JsonArray()
    };

    // A child fragment is consumed by the merge: its nodes move into the
    // target, never copied, so each compiled node is built once.
    private static void Merge(JsonObject target, JsonObject source)
    {
        foreach (var key in new[] { "cells", "edges", "edgeGroups", "recurrenceAuthorities", "requiredProviderSlots" })
        {
            var list = (JsonArray)target[key]!;
            foreach (var item in Take((JsonArray)source[key]!)) list.Add(item);
        }
    }

    // The nodes of an array, detached from it so another parent can hold them.
    internal static JsonNode?[] Take(JsonArray source)
    {
        var items = source.ToArray();
        source.Clear();
        return items;
    }

    private static JsonObject? Expression(JsonNode? value) =>
        value is JsonObject source && source["op"] is JsonValue op && op.TryGetValue<string>(out var text) && text.Length > 0 ? source : null;

    private static List<(string Key, JsonObject Node)> ChildExpressions(JsonObject node)
    {
        var children = new List<(string, JsonObject)>();
        foreach (var key in node.Select(item => item.Key).OrderBy(key => key, StringComparer.Ordinal))
        {
            if (ControlKeys.Contains(key)) continue;
            var value = node[key];
            var direct = Expression(value);
            if (direct is not null) children.Add((key, direct));
            else if (value is JsonArray array)
            {
                for (var index = 0; index < array.Count; index++)
                {
                    var nested = Expression(array[index]);
                    if (nested is not null) children.Add(($"{key}/{index}", nested));
                }
            }
            else if (value is JsonObject nestedObject)
            {
                foreach (var (nestedKey, item) in nestedObject)
                {
                    var nested = Expression(item);
                    if (nested is not null) children.Add(($"{key}/{nestedKey}", nested));
                }
            }
        }
        return children;
    }

    private JsonObject CompileNode(string transformationId, JsonObject node, string parentCellId, string pointer, string authorityDigest, int maximumCollectionIterations, string scopeId)
    {
        var op = node["op"]!.GetValue<string>();
        var safePointer = System.Text.RegularExpressions.Regex.Replace(pointer, "[^a-zA-Z0-9._-]+", ".")
            .Trim('.');
        var cellId = $"cell:mechanic:{scopeId}:{safePointer}";
        if (op == "if")
            return CompileIf(transformationId, node, parentCellId, pointer, cellId, authorityDigest, maximumCollectionIterations, scopeId);
        var result = Empty();
        result["exitCellIds"] = new JsonArray(cellId);
        var children = ChildExpressions(node)
            .Select(child => CompileNode(transformationId, child.Node, parentCellId, $"{pointer}/{child.Key}", authorityDigest, maximumCollectionIterations, scopeId))
            .ToList();
        foreach (var child in children) Merge(result, child);
        var providerSlotId = $"slot:mechanic:{scopeId}:{safePointer}";
        var variants = CollectionOperators.Contains(op) ? new JsonArray { "CONTINUE", "STOP" } : new JsonArray { "VALUE" };
        ((JsonArray)result["cells"]!).Add(new JsonObject
        {
            ["cellId"] = cellId,
            ["semanticAddress"] = $"{transformationId}#/{pointer}",
            ["altitude"] = "mechanic",
            ["parentCellId"] = parentCellId,
            ["input"] = new JsonObject { ["portId"] = $"{cellId}:input", ["contractId"] = "semantic-value.v1", ["cardinality"] = children.Count > 1 ? "named-product" : "one" },
            ["execution"] = new JsonObject
            {
                ["kind"] = "mechanic",
                ["authorityId"] = $"mechanic:{op}.v1",
                ["authorityDigest"] = GraphCanonical.Sha256(node),
                ["protocolRef"] = "cell-execution-protocol.v1",
                ["providerSlotId"] = providerSlotId,
                ["configuration"] = node.DeepClone()
            },
            ["outcome"] = new JsonObject { ["portId"] = $"{cellId}:outcome", ["contractId"] = "semantic-value.v1", ["variants"] = variants },
            ["sourcePointers"] = new JsonArray($"semantic-transformation.authority.json#/{pointer}"),
            ["sourceAuthorityDigests"] = new JsonArray(authorityDigest)
        });
        var constraints = new JsonArray { "target-neutral" };
        if (!CollectionOperators.Contains(op)) constraints.Add("deterministic");
        ((JsonArray)result["requiredProviderSlots"]!).Add(new JsonObject
        {
            ["slotId"] = providerSlotId,
            ["cellId"] = cellId,
            ["mechanicId"] = op,
            ["profileConstraints"] = constraints
        });
        if (children.Count == 0) result["entryCellIds"] = new JsonArray(cellId);
        else
        {
            result["entryCellIds"] = ((JsonArray)children[0]["entryCellIds"]!).DeepClone();
            for (var index = 0; index < children.Count - 1; index++)
                ((JsonArray)result["edges"]!).Add(Edge($"{cellId}:dependency:{index + 1}", "sequence",
                    ((JsonArray)children[index]["exitCellIds"]!)[0]!.GetValue<string>(),
                    ((JsonArray)children[index + 1]["entryCellIds"]!)[0]!.GetValue<string>(), authorityDigest, pointer));
            ((JsonArray)result["edges"]!).Add(Edge($"{cellId}:dependency:result", "sequence",
                ((JsonArray)children[^1]["exitCellIds"]!)[0]!.GetValue<string>(), cellId, authorityDigest, pointer));
        }
        if (CollectionOperators.Contains(op))
        {
            var recurrenceAuthorityId = $"recurrence:{scopeId}:{safePointer}";
            var groupId = $"group:{recurrenceAuthorityId}";
            var recur = Edge($"{cellId}:recur", "recurrence", cellId, cellId, authorityDigest, pointer, "CONTINUE", groupId, recurrenceAuthorityId);
            ((JsonArray)result["edges"]!).Add(recur);
            ((JsonArray)result["edgeGroups"]!).Add(new JsonObject
            {
                ["groupId"] = groupId,
                ["kind"] = "recurrence",
                ["edgeIds"] = new JsonArray(recur["edgeId"]!.DeepClone()),
                ["policy"] = "bounded"
            });
            ((JsonArray)result["recurrenceAuthorities"]!).Add(new JsonObject
            {
                ["recurrenceAuthorityId"] = recurrenceAuthorityId,
                ["continuationVariant"] = "CONTINUE",
                ["stopVariant"] = "STOP",
                ["maximumIterations"] = maximumCollectionIterations,
                ["cancellationPolicy"] = "immediate",
                ["authorityDigest"] = GraphCanonical.Sha256(new JsonObject
                {
                    ["transformationId"] = transformationId,
                    ["scopeId"] = scopeId,
                    ["pointer"] = pointer,
                    ["maximumCollectionIterations"] = maximumCollectionIterations
                })
            });
        }
        return result;
    }

    private JsonObject CompileIf(string transformationId, JsonObject node, string parentCellId, string pointer, string cellId, string authorityDigest, int maximumCollectionIterations, string scopeId)
    {
        var when = Expression(node["when"]);
        var thenValue = Expression(node["then"]);
        var elseValue = Expression(node["else"]);
        if (when is null || thenValue is null || elseValue is null)
            throw new InvalidOperationException($"TRANSFORMATION_IF_INCOMPLETE: '{pointer}'.");
        var predicate = CompileNode(transformationId, when, parentCellId, $"{pointer}/when", authorityDigest, maximumCollectionIterations, scopeId);
        var selected = CompileNode(transformationId, thenValue, parentCellId, $"{pointer}/then", authorityDigest, maximumCollectionIterations, scopeId);
        var alternate = CompileNode(transformationId, elseValue, parentCellId, $"{pointer}/else", authorityDigest, maximumCollectionIterations, scopeId);
        var result = Empty();
        result["entryCellIds"] = ((JsonArray)predicate["entryCellIds"]!).DeepClone();
        result["exitCellIds"] = new JsonArray(cellId);
        Merge(result, predicate);
        Merge(result, selected);
        Merge(result, alternate);
        var routerId = $"{cellId}:selection";
        ((JsonArray)result["cells"]!).Add(new JsonObject
        {
            ["cellId"] = routerId,
            ["semanticAddress"] = $"{transformationId}#/{pointer}/selection",
            ["altitude"] = "mechanic",
            ["parentCellId"] = parentCellId,
            ["input"] = new JsonObject { ["portId"] = $"{routerId}:input", ["contractId"] = "semantic-value.v1" },
            ["execution"] = new JsonObject
            {
                ["kind"] = "junction",
                ["authorityId"] = "junction:boolean-selection.v1",
                ["authorityDigest"] = GraphCanonical.Sha256(node["when"]!),
                ["protocolRef"] = "cell-execution-protocol.v1"
            },
            ["outcome"] = new JsonObject { ["portId"] = $"{routerId}:outcome", ["contractId"] = "semantic-value.v1", ["variants"] = new JsonArray { "TRUE", "FALSE" } },
            ["sourcePointers"] = new JsonArray($"semantic-transformation.authority.json#/{pointer}/when"),
            ["sourceAuthorityDigests"] = new JsonArray(authorityDigest)
        });
        var resultSlotId = $"slot:mechanic:{scopeId}:{System.Text.RegularExpressions.Regex.Replace(pointer, "[^a-zA-Z0-9._-]+", ".")}:result";
        ((JsonArray)result["cells"]!).Add(new JsonObject
        {
            ["cellId"] = cellId,
            ["semanticAddress"] = $"{transformationId}#/{pointer}",
            ["altitude"] = "mechanic",
            ["parentCellId"] = parentCellId,
            ["input"] = new JsonObject { ["portId"] = $"{cellId}:input", ["contractId"] = "semantic-value.v1" },
            ["execution"] = new JsonObject
            {
                ["kind"] = "mechanic",
                ["authorityId"] = "mechanic:identity.v1",
                ["authorityDigest"] = GraphCanonical.Sha256(node),
                ["protocolRef"] = "cell-execution-protocol.v1",
                ["providerSlotId"] = resultSlotId
            },
            ["outcome"] = new JsonObject { ["portId"] = $"{cellId}:outcome", ["contractId"] = "semantic-value.v1", ["variants"] = new JsonArray { "VALUE" } },
            ["sourcePointers"] = new JsonArray($"semantic-transformation.authority.json#/{pointer}"),
            ["sourceAuthorityDigests"] = new JsonArray(authorityDigest)
        });
        ((JsonArray)result["requiredProviderSlots"]!).Add(new JsonObject
        {
            ["slotId"] = resultSlotId,
            ["cellId"] = cellId,
            ["mechanicId"] = "identity",
            ["profileConstraints"] = new JsonArray { "deterministic", "target-neutral" }
        });
        ((JsonArray)result["edges"]!).Add(Edge($"{routerId}:predicate", "sequence", ((JsonArray)predicate["exitCellIds"]!)[0]!.GetValue<string>(), routerId, authorityDigest, pointer));
        var groupId = $"group:{routerId}";
        var trueEdge = Edge($"{routerId}:true", "selection", routerId, ((JsonArray)selected["entryCellIds"]!)[0]!.GetValue<string>(), authorityDigest, pointer, "TRUE", groupId, null);
        var falseEdge = Edge($"{routerId}:false", "selection", routerId, ((JsonArray)alternate["entryCellIds"]!)[0]!.GetValue<string>(), authorityDigest, pointer, "FALSE", groupId, null);
        ((JsonArray)result["edges"]!).Add(trueEdge);
        ((JsonArray)result["edges"]!).Add(falseEdge);
        ((JsonArray)result["edgeGroups"]!).Add(new JsonObject
        {
            ["groupId"] = groupId,
            ["kind"] = "selection",
            ["edgeIds"] = new JsonArray(trueEdge["edgeId"]!.DeepClone(), falseEdge["edgeId"]!.DeepClone()),
            ["policy"] = "exactly-one",
            ["exhaustive"] = true,
            ["exclusive"] = true,
            ["defaultEdgeId"] = falseEdge["edgeId"]!.DeepClone()
        });
        ((JsonArray)result["edges"]!).Add(Edge($"{cellId}:then-result", "sequence", ((JsonArray)selected["exitCellIds"]!)[0]!.GetValue<string>(), cellId, authorityDigest, pointer));
        ((JsonArray)result["edges"]!).Add(Edge($"{cellId}:else-result", "sequence", ((JsonArray)alternate["exitCellIds"]!)[0]!.GetValue<string>(), cellId, authorityDigest, pointer));
        return result;
    }

    private JsonObject Edge(string edgeId, string kind, string fromCellId, string toCellId, string authorityDigest, string pointer, string? selectsVariant = null, string? groupId = null, string? recurrenceAuthorityId = null)
    {
        var edge = new JsonObject
        {
            ["edgeId"] = edgeId,
            ["kind"] = kind,
            ["from"] = new JsonObject { ["cellId"] = fromCellId, ["portId"] = $"{fromCellId}:outcome" },
            ["to"] = new JsonObject { ["cellId"] = toCellId, ["portId"] = $"{toCellId}:input" },
            ["edgeContractId"] = "semantic-value.v1",
            ["authorityDigest"] = authorityDigest,
            ["sourcePointers"] = new JsonArray($"semantic-transformation.authority.json#/{pointer}")
        };
        if (selectsVariant is not null) edge["selectsVariant"] = selectsVariant;
        if (groupId is not null) edge["groupId"] = groupId;
        if (recurrenceAuthorityId is not null) edge["recurrenceAuthorityId"] = recurrenceAuthorityId;
        return edge;
    }
}

internal sealed class SemanticExecutionGraphValidator
{
    /// <param name="normalized">
    /// The graph is the normalizer's own output, so one more normalization
    /// proves idempotence; otherwise two are compared.
    /// </param>
    public JsonObject Validate(JsonObject graph, JsonObject? overlay = null, bool normalized = false)
    {
        var findings = new List<JsonObject>();
        var cellById = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var cell in (JsonArray)graph["cells"]!) cellById[cell!["cellId"]!.GetValue<string>()] = (JsonObject)cell;
        var edgeById = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var edge in (JsonArray)graph["edges"]!) edgeById[edge!["edgeId"]!.GetValue<string>()] = (JsonObject)edge;
        var groupById = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var group in (JsonArray)graph["edgeGroups"]!) groupById[group!["groupId"]!.GetValue<string>()] = (JsonObject)group;
        var recurrenceById = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var item in (JsonArray)graph["recurrenceAuthorities"]!) recurrenceById[item!["recurrenceAuthorityId"]!.GetValue<string>()] = (JsonObject)item;
        var edges = (JsonArray)graph["edges"]!;
        // Each edge's endpoints and kind, read once; every check below looks
        // them up instead of scanning the edges again.
        var edgeFacts = edges.Select(item => (JsonObject)item!).Select(edge => (
            Edge: edge,
            Kind: edge["kind"]!.GetValue<string>(),
            From: edge["from"]!["cellId"]!.GetValue<string>(),
            To: edge["to"]!["cellId"]!.GetValue<string>())).ToList();
        var executableSources = edgeFacts.Where(fact => fact.Kind is not "return" and not "testimony")
            .Select(fact => fact.From).ToHashSet(StringComparer.Ordinal);
        var cancellationSources = edgeFacts.Where(fact => fact.Kind == "cancellation")
            .Select(fact => fact.From).ToHashSet(StringComparer.Ordinal);
        var returnPaths = edgeFacts.Where(fact => fact.Kind == "return")
            .Select(fact => (fact.From, fact.To)).ToHashSet();
        var successors = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        foreach (var fact in edgeFacts)
        {
            if (!successors.TryGetValue(fact.From, out var targets)) successors[fact.From] = targets = new List<string>();
            targets.Add(fact.To);
        }
        var recurrenceEdgesByAuthority = new Dictionary<string, List<JsonObject>>(StringComparer.Ordinal);
        foreach (var fact in edgeFacts.Where(fact => fact.Kind == "recurrence"))
        {
            var authorityId = OptionalText(fact.Edge["recurrenceAuthorityId"]);
            if (authorityId is null) continue;
            if (!recurrenceEdgesByAuthority.TryGetValue(authorityId, out var members))
                recurrenceEdgesByAuthority[authorityId] = members = new List<JsonObject>();
            members.Add(fact.Edge);
        }
        foreach (var duplicate in Duplicates(((JsonArray)graph["cells"]!).Select(item => item!["cellId"]!.GetValue<string>())))
            findings.Add(Finding("DUPLICATE_CELL_ID", duplicate, "Cell identity is not unique."));
        foreach (var duplicate in Duplicates(((JsonArray)graph["edges"]!).Select(item => item!["edgeId"]!.GetValue<string>())))
            findings.Add(Finding("DUPLICATE_EDGE_ID", duplicate, "Edge identity is not unique."));
        foreach (var duplicate in Duplicates(((JsonArray)graph["edgeGroups"]!).Select(item => item!["groupId"]!.GetValue<string>())))
            findings.Add(Finding("DUPLICATE_GROUP_ID", duplicate, "Edge-group identity is not unique."));
        foreach (var duplicate in Duplicates(((JsonArray)graph["requiredProviderSlots"]!).Select(item => item!["slotId"]!.GetValue<string>())))
            findings.Add(Finding("DUPLICATE_PROVIDER_SLOT_ID", duplicate, "Provider-slot identity is not unique."));
        foreach (var duplicate in Duplicates(((JsonArray)graph["recurrenceAuthorities"]!).Select(item => item!["recurrenceAuthorityId"]!.GetValue<string>())))
            findings.Add(Finding("DUPLICATE_RECURRENCE_AUTHORITY_ID", duplicate, "Recurrence authority identity is not unique."));
        var rootCellId = graph["rootCellId"]!.GetValue<string>();
        if (!cellById.ContainsKey(rootCellId)) findings.Add(Finding("MISSING_ROOT_CELL", rootCellId, "The graph root does not resolve to a cell."));
        foreach (var cell in (JsonArray)graph["cells"]!)
        {
            var cellObject = (JsonObject)cell!;
            var execution = (JsonObject)cellObject["execution"]!;
            var cellId = cellObject["cellId"]!.GetValue<string>();
            if (OptionalText(execution["protocolRef"]) != "cell-execution-protocol.v1")
                findings.Add(Finding("MISSING_CELL_PROTOCOL", cellId, "Cell does not reference the universal protocol."));
            if (cellObject["sourcePointers"] is not JsonArray pointers || pointers.Count == 0
                || cellObject["sourceAuthorityDigests"] is not JsonArray digests || digests.Count == 0)
                findings.Add(Finding("MISSING_SOURCE_LINEAGE", cellId, "Cell source pointer and authority digest are required."));
            var parent = OptionalText(cellObject["parentCellId"]);
            if (parent is not null && !cellById.ContainsKey(parent))
                findings.Add(Finding("MISSING_PARENT_CELL", cellId, $"Parent '{parent}' does not exist."));
            if (OptionalText(cellObject["altitude"]) == "physical" && cellObject["primitiveProfileId"] is null && execution["primitiveProfileId"] is null)
                findings.Add(Finding("MISSING_PHYSICAL_PRIMITIVE_PROFILE", cellId, "Physical cells require a primitive profile."));
            if (cellObject["terminal"] is JsonValue terminal && terminal.GetValue<bool>()
                && executableSources.Contains(cellId))
                findings.Add(Finding("TERMINAL_CELL_HAS_OUTGOING_EDGE", cellId, "Terminal cells cannot continue executable topology."));
        }
        foreach (var edgeNode in edges)
        {
            var edge = (JsonObject)edgeNode!;
            var edgeId = edge["edgeId"]!.GetValue<string>();
            var source = cellById.GetValueOrDefault(edge["from"]!["cellId"]!.GetValue<string>());
            var target = cellById.GetValueOrDefault(edge["to"]!["cellId"]!.GetValue<string>());
            if (source is null || target is null)
            {
                findings.Add(Finding("ORPHAN_EDGE", edgeId, "One or both edge endpoints do not exist."));
                continue;
            }
            var kind = edge["kind"]!.GetValue<string>();
            if (source["outcome"]!["portId"]!.GetValue<string>() != edge["from"]!["portId"]!.GetValue<string>())
                findings.Add(Finding("EDGE_SOURCE_PORT_MISMATCH", edgeId, "Edge source is not the cell outcome port."));
            if (kind != "return" && target["input"]!["portId"]!.GetValue<string>() != edge["to"]!["portId"]!.GetValue<string>())
                findings.Add(Finding("EDGE_DESTINATION_PORT_MISMATCH", edgeId, "Edge destination is not the cell input port."));
            if (kind == "return" && target["outcome"]!["portId"]!.GetValue<string>() != edge["to"]!["portId"]!.GetValue<string>())
                findings.Add(Finding("RETURN_PORT_MISMATCH", edgeId, "Return edge must target the parent outcome port."));
            if (source["outcome"]!["contractId"]!.GetValue<string>() != target["input"]!["contractId"]!.GetValue<string>()
                && kind != "return" && edge["bindingAuthorityId"] is null)
                findings.Add(Finding("EDGE_CONTRACT_MISMATCH", edgeId, "Different endpoint contracts require binding authority."));
            var groupId = OptionalText(edge["groupId"]);
            if (groupId is not null && !groupById.ContainsKey(groupId))
                findings.Add(Finding("MISSING_EDGE_GROUP", edgeId, $"Group '{groupId}' does not exist."));
            var selectsVariant = OptionalText(edge["selectsVariant"]);
            if (selectsVariant is not null && !((source["outcome"]!["variants"] as JsonArray) ?? new JsonArray()).Any(item => item!.GetValue<string>() == selectsVariant))
                findings.Add(Finding("UNDECLARED_BRANCH_VARIANT", edgeId, $"Edge selects '{selectsVariant}', which '{source["cellId"]!.GetValue<string>()}' does not declare."));
            var recurrenceAuthorityId = OptionalText(edge["recurrenceAuthorityId"]);
            if (kind == "recurrence" && (recurrenceAuthorityId is null || !recurrenceById.ContainsKey(recurrenceAuthorityId)))
                findings.Add(Finding("UNDECLARED_RECURRENCE", edgeId, "Recurrence edge has no admitted bounded authority."));
            if (kind == "recurrence" && recurrenceAuthorityId is not null && recurrenceById.TryGetValue(recurrenceAuthorityId, out var authority))
            {
                var admitted = (authority["continuationVariants"] as JsonArray)?.Select(item => item!.GetValue<string>()).ToList()
                    ?? new List<string> { authority["continuationVariant"]!.GetValue<string>() };
                if (selectsVariant is null || !admitted.Contains(selectsVariant))
                    findings.Add(Finding("RECURRENCE_CONTINUATION_VARIANT_MISMATCH", edgeId, $"Recurrence edge variant '{selectsVariant ?? "<missing>"}' is not admitted by '{recurrenceAuthorityId}'."));
            }
        }
        foreach (var authorityNode in (JsonArray)graph["recurrenceAuthorities"]!)
        {
            var authority = (JsonObject)authorityNode!;
            var recurrenceAuthorityId = authority["recurrenceAuthorityId"]!.GetValue<string>();
            if (authority["maximumIterations"] is not JsonValue bound || !bound.TryGetValue<int>(out var maximum) || maximum < 1)
                findings.Add(Finding("INVALID_RECURRENCE_BOUND", recurrenceAuthorityId, "Recurrence maximumIterations must be a positive integer."));
            if (authority["budgetContractId"] is not null && authority["budgetValuePath"] is null)
                findings.Add(Finding("RECURRENCE_BUDGET_VALUE_PATH_REQUIRED", recurrenceAuthorityId, "An input-bound recurrence budget requires budgetValuePath."));
            if (authority["budgetValuePath"] is not null && authority["budgetContractId"] is null)
                findings.Add(Finding("RECURRENCE_BUDGET_CONTRACT_REQUIRED", recurrenceAuthorityId, "budgetValuePath requires budgetContractId."));
            var recurrenceEdges = recurrenceEdgesByAuthority.GetValueOrDefault(recurrenceAuthorityId) ?? new List<JsonObject>();
            var sourceVariants = new HashSet<string>(StringComparer.Ordinal);
            foreach (var edge in recurrenceEdges)
                foreach (var variant in (cellById[edge!["from"]!["cellId"]!.GetValue<string>()]["outcome"]!["variants"] as JsonArray) ?? new JsonArray())
                    sourceVariants.Add(variant!.GetValue<string>());
            if (!sourceVariants.Contains(authority["stopVariant"]!.GetValue<string>()))
                findings.Add(Finding("RECURRENCE_STOP_VARIANT_UNDECLARED", recurrenceAuthorityId, $"No recurrence source declares stop variant '{authority["stopVariant"]!.GetValue<string>()}'."));
            if (OptionalText(authority["cancellationPolicy"]) == "route-cancelled")
            {
                foreach (var destination in recurrenceEdges.Select(edge => edge!["to"]!["cellId"]!.GetValue<string>()).Distinct(StringComparer.Ordinal))
                    if (!cancellationSources.Contains(destination))
                        findings.Add(Finding("RECURRENCE_CANCELLATION_ROUTE_MISSING", destination, $"Recurrence '{recurrenceAuthorityId}' requires a cancellation edge at its iteration boundary."));
            }
        }
        foreach (var groupNode in (JsonArray)graph["edgeGroups"]!)
        {
            var group = (JsonObject)groupNode!;
            var groupId = group["groupId"]!.GetValue<string>();
            var edgeIds = (JsonArray)group["edgeIds"]!;
            foreach (var edgeId in edgeIds)
                if (!edgeById.ContainsKey(edgeId!.GetValue<string>()))
                    findings.Add(Finding("MISSING_GROUP_EDGE", groupId, $"Group edge '{edgeId!.GetValue<string>()}' does not exist."));
            var members = edgeIds.Select(edgeId => edgeById.GetValueOrDefault(edgeId!.GetValue<string>())).Where(edge => edge is not null).Select(edge => edge!).ToList();
            if (members.Any(edge => OptionalText(edge["groupId"]) != groupId || edge["kind"]!.GetValue<string>() != group["kind"]!.GetValue<string>()))
                findings.Add(Finding("EDGE_GROUP_MEMBERSHIP_MISMATCH", groupId, "Group members must name the group and topology kind."));
            var kind = group["kind"]!.GetValue<string>();
            if (kind == "selection")
            {
                if (group["exhaustive"] is not JsonValue exhaustive || !exhaustive.GetValue<bool>())
                    findings.Add(Finding("NON_EXHAUSTIVE_BRANCH_AUTHORITY", groupId, "Selection groups must be explicitly exhaustive."));
                if (group["exclusive"] is not JsonValue exclusive || !exclusive.GetValue<bool>())
                    findings.Add(Finding("NON_EXCLUSIVE_BRANCH_AUTHORITY", groupId, "Selection groups must be explicitly exclusive."));
                var variants = members.Select(edge => OptionalText(edge["selectsVariant"])).Where(value => value is not null).Select(value => value!).ToList();
                foreach (var variant in Duplicates(variants))
                    findings.Add(Finding("DUPLICATE_BRANCH_VARIANT", groupId, $"Variant '{variant}' is selected more than once."));
                var defaultEdgeId = OptionalText(group["defaultEdgeId"]);
                if (defaultEdgeId is not null && !edgeIds.Any(item => item!.GetValue<string>() == defaultEdgeId))
                    findings.Add(Finding("INVALID_DEFAULT_EDGE", groupId, "Default edge is not a group member."));
            }
            if (kind == "broadcast" && OptionalText(group["policy"]) != "all")
                findings.Add(Finding("INVALID_BROADCAST_POLICY", groupId, "Broadcast requires the all policy."));
            if (kind == "join")
            {
                var produced = members.Where(edge => OptionalText(edge["joinSlotId"]) is not null).Select(edge => OptionalText(edge["joinSlotId"])!).ToHashSet(StringComparer.Ordinal);
                foreach (var slotId in (group["requiredSlotIds"] as JsonArray) ?? new JsonArray())
                    if (!produced.Contains(slotId!.GetValue<string>()))
                        findings.Add(Finding("JOIN_INPUT_UNSATISFIED", groupId, $"Required join slot '{slotId!.GetValue<string>()}' has no producer."));
            }
        }
        foreach (var edge in UndeclaredCycleEdges(edgeFacts))
            findings.Add(Finding("UNDECLARED_RECURRENCE", edge["edgeId"]!.GetValue<string>(), "Cycle is reachable without traversing an admitted recurrence edge."));
        if (cellById.ContainsKey(rootCellId))
        {
            var entriesByParent = new Dictionary<string, List<string>>(StringComparer.Ordinal);
            foreach (var decomposition in ((JsonArray)graph["decompositions"]!).OfType<JsonObject>())
            {
                var parentCellId = decomposition["parentCellId"]!.GetValue<string>();
                if (!entriesByParent.TryGetValue(parentCellId, out var entries)) entriesByParent[parentCellId] = entries = new List<string>();
                foreach (var entry in (JsonArray)decomposition["entryCellIds"]!) entries.Add(entry!.GetValue<string>());
            }
            var reached = new HashSet<string>(StringComparer.Ordinal);
            var pending = new Queue<string>();
            pending.Enqueue(rootCellId);
            while (pending.Count > 0)
            {
                var current = pending.Dequeue();
                if (!reached.Add(current)) continue;
                foreach (var next in successors.GetValueOrDefault(current) ?? new List<string>()) pending.Enqueue(next);
                foreach (var entry in entriesByParent.GetValueOrDefault(current) ?? new List<string>()) pending.Enqueue(entry);
            }
            foreach (var cell in (JsonArray)graph["cells"]!)
                if (!reached.Contains(cell!["cellId"]!.GetValue<string>()))
                    findings.Add(Finding("UNREACHABLE_CELL", cell!["cellId"]!.GetValue<string>(), "Cell is not reachable from the graph root."));
        }
        foreach (var decompositionNode in (JsonArray)graph["decompositions"]!)
        {
            var decomposition = (JsonObject)decompositionNode!;
            var parentCellId = decomposition["parentCellId"]!.GetValue<string>();
            if (!cellById.ContainsKey(parentCellId))
                findings.Add(Finding("MISSING_DECOMPOSITION_PARENT", parentCellId, "Decomposition parent does not exist."));
            foreach (var identity in ((JsonArray)decomposition["entryCellIds"]!).Concat((JsonArray)decomposition["exitCellIds"]!))
                if (!cellById.ContainsKey(identity!.GetValue<string>()))
                    findings.Add(Finding("MISSING_DECOMPOSITION_CELL", identity!.GetValue<string>(), "Decomposition entry or exit does not exist."));
            foreach (var exitId in (JsonArray)decomposition["exitCellIds"]!)
                if (!returnPaths.Contains((exitId!.GetValue<string>(), parentCellId)))
                    findings.Add(Finding("MISSING_RETURN_PATH", exitId!.GetValue<string>(), "Every decomposition exit requires an explicit return edge."));
        }
        foreach (var slotNode in (JsonArray)graph["requiredProviderSlots"]!)
        {
            var slot = (JsonObject)slotNode!;
            var slotId = slot["slotId"]!.GetValue<string>();
            var cell = cellById.GetValueOrDefault(slot["cellId"]!.GetValue<string>());
            if (cell is null || OptionalText(cell["execution"]!["providerSlotId"]) != slotId)
                findings.Add(Finding("PROVIDER_SLOT_CELL_MISMATCH", slotId, "Provider slot must resolve to the declaring cell."));
            if (overlay is not null)
            {
                var matches = ((JsonArray)overlay["providerBindings"]!).Where(binding =>
                    binding!["slotId"]!.GetValue<string>() == slotId
                    && binding["cellId"]!.GetValue<string>() == slot["cellId"]!.GetValue<string>()
                    && binding["mechanicId"]!.GetValue<string>() == slot["mechanicId"]!.GetValue<string>()).Count();
                if (matches != 1)
                    findings.Add(Finding("PROVIDER_BINDING_DIVERGENCE", slotId, $"Expected exactly one provider binding, observed {matches}."));
            }
        }
        if (overlay is not null)
        {
            var digest = GraphCanonical.CanonicalDigest(graph);
            if (overlay["graphId"]?.GetValue<string>() != graph["graphId"]!.GetValue<string>() || overlay["canonicalGraphDigest"]?.GetValue<string>() != digest)
                findings.Add(Finding("CANONICAL_TOPOLOGY_DIVERGENCE", OptionalText(overlay["overlayId"]) ?? "overlay", "Overlay is not bound to these canonical graph bytes."));
            var canonicalIds = ((JsonArray)graph["cells"]!).Select(cell => cell!["cellId"]!.GetValue<string>())
                .Concat(edges.Select(edge => edge!["edgeId"]!.GetValue<string>())).ToHashSet(StringComparer.Ordinal);
            foreach (var identity in ((JsonArray)overlay["physicalCells"]!).Select(cell => cell!["cellId"]!.GetValue<string>())
                .Concat(((JsonArray)overlay["physicalEdges"]!).Select(edge => edge!["edgeId"]!.GetValue<string>())))
                if (canonicalIds.Contains(identity))
                    findings.Add(Finding("OVERLAY_SEMANTIC_MUTATION", identity, "Overlay physical identities cannot replace canonical identities."));
        }
        if (OptionalText(graph["graphType"]) == "sda-semantic-execution-graph.v2")
        {
            var graphId = graph["graphId"]!.GetValue<string>();
            if (graph["requiredExecutionFeatures"] is not JsonArray requiredExecutionFeatures || requiredExecutionFeatures.Count == 0)
                findings.Add(Finding("MISSING_REQUIRED_EXECUTION_FEATURES", graphId, "Graph-v2 requires the execution features it declares."));
            if (OptionalText(graph["readyArbitration"]) != "causal-activation-order.v1")
                findings.Add(Finding("READY_ARBITRATION_UNSUPPORTED", graphId, "Graph-v2 requires the causal-activation-order.v1 ready arbitration."));
            var declaredDispatchAuthorityIds = new HashSet<string>(StringComparer.Ordinal);
            foreach (var authority in (graph["dispatchAuthorities"] as JsonArray ?? new JsonArray()).OfType<JsonObject>())
                if (OptionalText(authority["dispatchAuthorityId"]) is { } authorityId)
                    declaredDispatchAuthorityIds.Add(authorityId);
            foreach (var group in ((JsonArray)graph["edgeGroups"]!).OfType<JsonObject>())
            {
                if (OptionalText(group["kind"]) != "broadcast") continue;
                var groupId = group["groupId"]!.GetValue<string>();
                var dispatchAuthorityId = OptionalText(group["dispatchAuthorityId"]);
                if (dispatchAuthorityId is null || !declaredDispatchAuthorityIds.Contains(dispatchAuthorityId))
                    findings.Add(Finding("GRAPH_DISPATCH_AUTHORITY_NOT_DECLARED", groupId, "Every graph-v2 broadcast group requires a declared dispatch authority."));
            }
        }
        var normalizedOnce = normalized ? graph : GraphCanonical.Normalize(graph);
        var normalizedTwice = GraphCanonical.Normalize(normalizedOnce);
        if (!JsonNode.DeepEquals(normalizedOnce, normalizedTwice))
            findings.Add(Finding("NON_DETERMINISTIC_GRAPH_NORMALIZATION", graph["graphId"]!.GetValue<string>(), "Graph normalization is not idempotent."));
        var ordered = findings.OrderBy(item => item["code"]!.GetValue<string>(), StringComparer.Ordinal)
            .ThenBy(item => item["subjectId"]!.GetValue<string>(), StringComparer.Ordinal).ToList();
        return new JsonObject
        {
            ["disposition"] = ordered.Count == 0 ? "ADMITTED" : "REJECTED",
            ["findings"] = new JsonArray(ordered.Select(item => (JsonNode)item.DeepClone()).ToArray())
        };
    }

    // An edge outside recurrence, return and testimony lies on a cycle exactly
    // when its target reaches its source over those edges, which is when both
    // endpoints share a strongly connected component (a self-edge always does).
    private static IEnumerable<JsonObject> UndeclaredCycleEdges(
        IReadOnlyList<(JsonObject Edge, string Kind, string From, string To)> edgeFacts)
    {
        var topology = edgeFacts.Where(fact => fact.Kind is not "return" and not "testimony" and not "recurrence").ToList();
        var outgoing = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        foreach (var fact in topology)
        {
            if (!outgoing.TryGetValue(fact.From, out var targets)) outgoing[fact.From] = targets = new List<string>();
            targets.Add(fact.To);
        }
        var component = StronglyConnectedComponents(outgoing, topology.SelectMany(fact => new[] { fact.From, fact.To }));
        return topology.Where(fact => component[fact.From] == component[fact.To]).Select(fact => fact.Edge);
    }

    // Tarjan's algorithm, iterative so a deep graph cannot exhaust the stack.
    private static Dictionary<string, int> StronglyConnectedComponents(
        Dictionary<string, List<string>> outgoing, IEnumerable<string> vertices)
    {
        var index = new Dictionary<string, int>(StringComparer.Ordinal);
        var low = new Dictionary<string, int>(StringComparer.Ordinal);
        var component = new Dictionary<string, int>(StringComparer.Ordinal);
        var onStack = new HashSet<string>(StringComparer.Ordinal);
        var stack = new Stack<string>();
        var none = new List<string>();
        var next = 0;
        var components = 0;
        foreach (var root in vertices)
        {
            if (index.ContainsKey(root)) continue;
            var work = new Stack<(string Vertex, int Successor)>();
            index[root] = low[root] = next++;
            stack.Push(root);
            onStack.Add(root);
            work.Push((root, 0));
            while (work.Count > 0)
            {
                var (vertex, successor) = work.Pop();
                var targets = outgoing.GetValueOrDefault(vertex) ?? none;
                if (successor < targets.Count)
                {
                    work.Push((vertex, successor + 1));
                    var target = targets[successor];
                    if (!index.ContainsKey(target))
                    {
                        index[target] = low[target] = next++;
                        stack.Push(target);
                        onStack.Add(target);
                        work.Push((target, 0));
                    }
                    else if (onStack.Contains(target))
                        low[vertex] = Math.Min(low[vertex], index[target]);
                    continue;
                }
                if (low[vertex] == index[vertex])
                {
                    string member;
                    do
                    {
                        member = stack.Pop();
                        onStack.Remove(member);
                        component[member] = components;
                    } while (member != vertex);
                    components++;
                }
                if (work.Count > 0)
                {
                    var parent = work.Peek().Vertex;
                    low[parent] = Math.Min(low[parent], low[vertex]);
                }
            }
        }
        return component;
    }

    private static IEnumerable<string> Duplicates(IEnumerable<string> values)
    {
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var found = new SortedSet<string>(StringComparer.Ordinal);
        foreach (var value in values) if (!seen.Add(value)) found.Add(value);
        return found;
    }

    private static JsonObject Finding(string code, string subjectId, string message) => new()
    {
        ["code"] = code,
        ["subjectId"] = subjectId,
        ["message"] = message
    };
}

internal static class GraphCanonical
{
    // Node's normalizeGraph uses String.prototype.localeCompare, so canonical
    // graph bytes depend on ICU collation. This reproduces the observed default
    // ICU order of printable ASCII across the Node, Python and C# compilers.
    private const string Collation = "_-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789aAbBcCdDeEfFgGhHiIjJkKlLmMnNoOpPqQrRsStTuUvVwWxXyYzZ";
    private static readonly Dictionary<char, int> Primary = BuildPrimary();
    private static readonly JsonSerializerOptions Serializer = new() { WriteIndented = false, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    private static Dictionary<char, int> BuildPrimary()
    {
        var map = new Dictionary<char, int>();
        foreach (var character in Collation)
        {
            var lower = char.ToLowerInvariant(character);
            if (!map.ContainsKey(lower)) map[lower] = map.Count;
        }
        return map;
    }

    private static int Rank(char character) => Primary.GetValueOrDefault(char.ToLowerInvariant(character), 1000 + character);

    private static int Tertiary(char character) => char.IsUpper(character) ? 1 : 0;

    public static int CompareCollated(string left, string right)
    {
        var length = Math.Max(left.Length, right.Length);
        for (var index = 0; index < length; index++)
        {
            var leftRank = index < left.Length ? Rank(left[index]) : -1;
            var rightRank = index < right.Length ? Rank(right[index]) : -1;
            if (leftRank != rightRank) return leftRank < rightRank ? -1 : 1;
        }
        for (var index = 0; index < length; index++)
        {
            var leftTertiary = index < left.Length ? Tertiary(left[index]) : -1;
            var rightTertiary = index < right.Length ? Tertiary(right[index]) : -1;
            if (leftTertiary != rightTertiary) return leftTertiary < rightTertiary ? -1 : 1;
        }
        return 0;
    }

    public static JsonNode Canonicalize(JsonNode? value)
    {
        if (value is JsonArray array) return new JsonArray(array.Select(item => item is null ? null : Canonicalize(item)).ToArray());
        if (value is not JsonObject source) return value?.DeepClone() ?? JsonValue.Create((string?)null)!;
        var result = new JsonObject();
        foreach (var item in source.OrderBy(item => item.Key, StringComparer.Ordinal))
            result[item.Key] = item.Value is null ? null : Canonicalize(item.Value);
        return result;
    }

    public static string Sha256(JsonNode value) => CanonicalJsonDigest.Sha256(value);

    // Node's normalizeGraph sorts entity arrays (cells, edges, decompositions,
    // groups, recurrences, slots) with String.prototype.localeCompare but sorts
    // every string-array member (source pointers, digests, variants, entry/exit
    // ids, group edges, constraints) with the default Array.prototype.sort,
    // which is UTF-16 code-unit order. Entity ordering keeps the observed ICU
    // collation; string arrays keep ordinal order so canonical bytes match Node.
    private static JsonArray SortedStrings(JsonArray values) =>
        new(values.Select(item => item!.GetValue<string>()).OrderBy(value => value, StringComparer.Ordinal)
            .Select(value => (JsonNode?)JsonValue.Create(value)).ToArray());

    public static JsonObject Normalize(JsonObject graph)
    {
        var authority = (JsonObject)graph["authority"]!;
        var cells = ((JsonArray)graph["cells"]!).Cast<JsonObject>().Select(cell =>
        {
            var clone = (JsonObject)cell.DeepClone();
            clone["sourcePointers"] = SortedStrings((JsonArray)clone["sourcePointers"]!);
            clone["sourceAuthorityDigests"] = SortedStrings((JsonArray)clone["sourceAuthorityDigests"]!);
            if (clone["outcome"] is JsonObject outcome && outcome["variants"] is JsonArray variants)
                outcome["variants"] = SortedStrings(variants);
            return clone;
        }).OrderBy(cell => cell["cellId"]!.GetValue<string>(), Comparer<string>.Create(CompareCollated)).ToArray();
        var edges = ((JsonArray)graph["edges"]!).Cast<JsonObject>().Select(edge =>
        {
            var clone = (JsonObject)edge.DeepClone();
            clone["sourcePointers"] = SortedStrings((JsonArray)clone["sourcePointers"]!);
            return clone;
        }).OrderBy(edge => edge["edgeId"]!.GetValue<string>(), Comparer<string>.Create(CompareCollated)).ToArray();
        var decompositions = ((JsonArray)graph["decompositions"]!).Cast<JsonObject>().Select(item =>
        {
            var clone = (JsonObject)item.DeepClone();
            clone["entryCellIds"] = SortedStrings((JsonArray)clone["entryCellIds"]!);
            clone["exitCellIds"] = SortedStrings((JsonArray)clone["exitCellIds"]!);
            return clone;
        }).OrderBy(item => item["parentCellId"]!.GetValue<string>(), Comparer<string>.Create(CompareCollated)).ToArray();
        var edgeGroups = ((JsonArray)graph["edgeGroups"]!).Cast<JsonObject>().Select(group =>
        {
            var clone = (JsonObject)group.DeepClone();
            clone["edgeIds"] = SortedStrings((JsonArray)clone["edgeIds"]!);
            if (clone["requiredSlotIds"] is JsonArray requiredSlotIds) clone["requiredSlotIds"] = SortedStrings(requiredSlotIds);
            return clone;
        }).OrderBy(group => group["groupId"]!.GetValue<string>(), Comparer<string>.Create(CompareCollated)).ToArray();
        var recurrences = ((JsonArray)graph["recurrenceAuthorities"]!).Cast<JsonObject>()
            .OrderBy(item => item["recurrenceAuthorityId"]!.GetValue<string>(), Comparer<string>.Create(CompareCollated)).ToArray();
        var slots = ((JsonArray)graph["requiredProviderSlots"]!).Cast<JsonObject>().Select(slot =>
        {
            var clone = (JsonObject)slot.DeepClone();
            clone["profileConstraints"] = SortedStrings((JsonArray)clone["profileConstraints"]!);
            return clone;
        }).OrderBy(slot => slot["slotId"]!.GetValue<string>(), Comparer<string>.Create(CompareCollated)).ToArray();
        var result = (JsonObject)graph.DeepClone();
        result["authority"] = new JsonObject
        {
            ["capabilityId"] = authority["capabilityId"]!.DeepClone(),
            ["authorityDigest"] = authority["authorityDigest"]!.DeepClone(),
            ["sourceRefs"] = SortedStrings((JsonArray)authority["sourceRefs"]!)
        };
        var normalizedAuthority = (JsonObject)result["authority"]!;
        foreach (var key in authority.Select(item => item.Key))
            if (key is not "capabilityId" and not "authorityDigest" and not "sourceRefs")
                normalizedAuthority[key] = authority[key]?.DeepClone();
        result["cells"] = new JsonArray(cells.Select(cell => (JsonNode)cell.DeepClone()).ToArray());
        result["edges"] = new JsonArray(edges.Select(edge => (JsonNode)edge.DeepClone()).ToArray());
        result["decompositions"] = new JsonArray(decompositions.Select(item => (JsonNode)item.DeepClone()).ToArray());
        result["edgeGroups"] = new JsonArray(edgeGroups.Select(item => (JsonNode)item.DeepClone()).ToArray());
        result["recurrenceAuthorities"] = new JsonArray(recurrences.Select(item => (JsonNode)item.DeepClone()).ToArray());
        result["requiredProviderSlots"] = new JsonArray(slots.Select(item => (JsonNode)item.DeepClone()).ToArray());
        return result;
    }

    public static string CanonicalDigest(JsonObject graph) => Sha256(Normalize(graph));
}
