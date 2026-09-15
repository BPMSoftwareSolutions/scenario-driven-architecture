import path from "node:path";
import type { ConsumerExecutionEmbodimentPlanV3, ExecutionCell } from "@sda/semantic-execution-graph-resolver";
import { sha256 } from "../../../primitives/sha256.js";
import type { ConsumerProjectionPlanFile } from "../../model/consumer-projection-plan.js";
import type { ConsumerInterfaceAuthority, JsonRecord } from "../../model/consumer-workspace-facts.js";
import { csharpExpressionPrelude, emitCsharpExpression } from "./expression-emitter.js";
import {
  CSHARP_CREDENTIAL_PORT,
  CSHARP_HTTP_EXCHANGE_PORT,
  type CsharpMechanicRegistry
} from "./mechanic-registry.js";

const SEMANTIC_VALUE_PROFILE = "sda-semantic-value-graph-provider.v1";
const PLATFORM_EFFECT_PROFILE = "sda-platform-effect-graph-provider.v1";
const COLLECTION_OPERATORS = Object.freeze(["map", "flat-map", "filter", "find", "some", "every"]);

export interface CsharpCapabilityExecutionEmitterInput {
  readonly repositoryRoot: string;
  readonly workspaceRoot: string;
  readonly plan: ConsumerExecutionEmbodimentPlanV3;
  readonly registry: CsharpMechanicRegistry;
  readonly fixtures: JsonRecord;
  readonly interfaceAuthority: ConsumerInterfaceAuthority;
  readonly sourcePointers: readonly string[];
}

function json(value: unknown): string {
  return JSON.stringify(value) ?? "null";
}

function rawString(content: string): string {
  let quotes = 3;
  while (content.includes('"'.repeat(quotes))) quotes += 1;
  const delimiter = '"'.repeat(quotes);
  return `${delimiter}${content}${delimiter}`;
}

function literal(value: unknown): string {
  return JSON.stringify(value) ?? "null";
}

function entry(relativePath: string, content: string, sourcePointers: readonly string[]): ConsumerProjectionPlanFile {
  return Object.freeze({ relativePath, content, digest: sha256(content), sourcePointers, target: "csharp" as const });
}

function classify(value: unknown): JsonRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : null;
}

function cellExpression(cell: ExecutionCell): JsonRecord | null {
  const configuration = classify(cell.execution.configuration);
  if (configuration && typeof configuration.op === "string") return configuration;
  const binding = classify(configuration?.binding);
  const bindingConfiguration = classify(binding?.configuration);
  const expression = classify(bindingConfiguration?.expression);
  return expression && typeof expression.op === "string" ? expression : null;
}

function uniqueSorted(values: readonly string[]): readonly string[] {
  return Object.freeze([...new Set(values)].sort((left, right) => left.localeCompare(right)));
}

interface EdgeBindingRealization {
  readonly bindingAuthorityId: string;
  readonly kind: "declarative-output" | "expression";
  readonly output?: unknown;
  readonly expression?: string;
}

function indentBlock(content: string, prefix: string): string {
  return content.split("\n").map((line) => (line.length === 0 ? line : `${prefix}${line}`)).join("\n");
}

export class CsharpCapabilityExecutionEmitter {
  emit(input: CsharpCapabilityExecutionEmitterInput): readonly ConsumerProjectionPlanFile[] {
    const { plan, registry } = input;
    const graph = plan.canonicalGraph;
    const projectedCsharpDir = path.join(input.workspaceRoot, "projected", "csharp");
    const adapterProjectRef = path.relative(
      projectedCsharpDir,
      path.join(input.repositoryRoot, "languages", "csharp", "src", "ScenarioKernel.Adapters", "ScenarioKernel.Adapters.csproj")
    ).replaceAll("/", "\\");

    const cellsById = new Map<string, ExecutionCell>(graph.cells.map((cell) => [cell.cellId, cell]));
    const slotResolutions = plan.realizationOverlay.providerBindings.map((binding) => {
      const cell = cellsById.get(binding.cellId);
      const resolution = registry.resolve(
        binding.mechanicId,
        cell?.execution.configuration as JsonRecord | undefined
      );
      return Object.freeze({ binding, resolution });
    });

    const authorityPointers = uniqueSorted([
      ...(graph.authority.sourceRefs ?? []),
      ...input.sourcePointers
    ]);
    const sourcePointerFallback = authorityPointers.length > 0 ? authorityPointers : [`capability:${plan.capabilityId}`];
    const executionPointers = uniqueSorted([
      ...authorityPointers,
      ...Object.values(plan.sourceMap).flat()
    ]);

    const compiledCells: { readonly cell: ExecutionCell; readonly expression: JsonRecord }[] = [];
    for (const { binding, resolution } of slotResolutions) {
      if (resolution.profileId === SEMANTIC_VALUE_PROFILE) {
        const cell = cellsById.get(binding.cellId)!;
        const expression = cellExpression(cell);
        if (expression) compiledCells.push({ cell, expression });
        continue;
      }
      if (resolution.profileId === PLATFORM_EFFECT_PROFILE) {
        if (binding.mechanicId !== CSHARP_CREDENTIAL_PORT && binding.mechanicId !== CSHARP_HTTP_EXCHANGE_PORT) {
          throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '${binding.mechanicId}'`);
        }
        continue;
      }
      throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '${binding.mechanicId}'`);
    }

    const edgeBindings: EdgeBindingRealization[] = [];
    for (const authority of plan.bindingAuthorities) {
      const bindingAuthorityId = typeof authority.id === "string" ? authority.id : "";
      const binding = classify(authority.binding);
      if (!bindingAuthorityId || !binding) continue;
      const platformCapabilityId = String(binding.platformCapabilityId ?? "");
      const configuration = classify(binding.configuration) ?? {};
      const resolution = registry.resolve(platformCapabilityId, configuration);
      if (resolution.sourceUnit === "composition" && resolution.composition === "declarative-output") {
        edgeBindings.push({ bindingAuthorityId, kind: "declarative-output", output: configuration.output });
        continue;
      }
      const expression = classify(configuration.expression);
      if (expression && (resolution.sourceUnit === "semantic-value" || resolution.sourceUnit === "state-projection")) {
        edgeBindings.push({ bindingAuthorityId, kind: "expression", expression: emitCsharpExpression(expression).expression });
        continue;
      }
      throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '${platformCapabilityId}'`);
    }

    const body = this.renderExecutionBody({ ...input, compiledCells, edgeBindings });
    const cli = this.renderCli();
    const projectedTest = this.renderProjectedTest();
    const cliProject = this.renderCliProject(adapterProjectRef);
    const testProject = this.renderTestProject(adapterProjectRef);
    return Object.freeze([
      entry("csharp/Program.generated.cs", body, executionPointers),
      entry("csharp/ProjectedConsumerCli.generated.cs", cli, sourcePointerFallback),
      entry("csharp/Capability.projected.test.generated.cs", projectedTest, sourcePointerFallback),
      entry("csharp/ProjectedConsumerCli.generated.csproj", cliProject, sourcePointerFallback),
      entry("csharp/ProjectedConsumerTest.generated.csproj", testProject, sourcePointerFallback)
    ].sort((left, right) => left.relativePath.localeCompare(right.relativePath)));
  }

  private renderExecutionBody(options: CsharpCapabilityExecutionEmitterInput & {
    readonly compiledCells: readonly { readonly cell: ExecutionCell; readonly expression: JsonRecord }[];
    readonly edgeBindings: readonly EdgeBindingRealization[];
  }): string {
    const { plan } = options;
    const lines: string[] = [];
    const push = (...values: string[]): void => { lines.push(...values); };
    push(
      "// GENERATED CAPABILITY EXECUTION BODY. Do not hand-edit.",
      `// canonicalGraphDigest: ${plan.canonicalGraphDigest}`,
      `// realizedGraphDigest: ${plan.realizedGraphDigest}`,
      "#nullable enable",
      "using System;",
      "using System.Collections.Generic;",
      "using System.Globalization;",
      "using System.Linq;",
      "using System.Security.Cryptography;",
      "using System.Text;",
      "using System.Text.Encodings.Web;",
      "using System.Text.Json;",
      "using System.Text.Json.Nodes;",
      "using ScenarioKernel.Adapters.Graph;",
      "using ScenarioKernel.Adapters.Schema;",
      "",
      "namespace Sda.ProjectedConsumer;",
      "",
      "public static class ProjectedCapabilityExecution",
      "{",
      `    public const string CapabilityId = ${literal(plan.capabilityId)};`,
      `    public const string CanonicalGraphDigest = ${literal(plan.canonicalGraphDigest)};`,
      `    public const string RealizedGraphDigest = ${literal(plan.realizedGraphDigest)};`,
      `    private const string PlanJson = ${rawString(json(plan))};`,
      `    private const string FixturesJson = ${rawString(json(options.fixtures))};`,
      "    public static readonly JsonObject Plan = JsonNode.Parse(PlanJson)!.AsObject();",
      "    public static readonly JsonObject CanonicalGraph = Plan[\"canonicalGraph\"]!.AsObject();",
      "    public static readonly JsonObject RealizationOverlay = Plan[\"realizationOverlay\"]!.AsObject();",
      "    public static readonly JsonObject ContractCatalog = Plan[\"contractCatalog\"] as JsonObject ?? new JsonObject();",
      "    public static readonly JsonArray BindingAuthorities = Plan[\"bindingAuthorities\"] as JsonArray ?? new JsonArray();",
      "    public static readonly JsonArray ConformanceClosures = Plan[\"conformanceClosures\"] as JsonArray ?? new JsonArray();",
      "    public static readonly JsonObject Fixtures = JsonNode.Parse(FixturesJson)!.AsObject();",
      `    private const string SemanticValueProfileId = ${literal(SEMANTIC_VALUE_PROFILE)};`,
      `    private const string PlatformEffectProfileId = ${literal(PLATFORM_EFFECT_PROFILE)};`,
      `    private static readonly HashSet<string> CollectionOperators = new(StringComparer.Ordinal) { ${[...COLLECTION_OPERATORS].map((operator) => literal(operator)).join(", ")} };`,
      "    private static readonly JsonSerializerOptions RelaxedJson = new()",
      "    {",
      "        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping",
      "    };",
      "    private static readonly Dictionary<string, JsonObject> CellsById = BuildCellsById();",
      "    private static readonly Dictionary<string, string> TerminalCells = FixtureTerminalCells(CanonicalGraph);",
      ""
    );
    push("    private static readonly Dictionary<string, Func<Dictionary<string, JsonNode?>, JsonNode?>> PureCells = new(StringComparer.Ordinal)");
    push("    {");
    for (const { cell, expression } of options.compiledCells) {
      push(`        [${literal(cell.cellId)}] = scope => ${emitCsharpExpression(expression).expression},`);
    }
    push("    };", "");
    push("    private static readonly Dictionary<string, Func<Dictionary<string, JsonNode?>, JsonNode?>> CollectionSources = new(StringComparer.Ordinal)");
    push("    {");
    for (const { cell, expression } of options.compiledCells) {
      if (!COLLECTION_OPERATORS.includes(String(expression.op)) || expression.from === undefined) continue;
      push(`        [${literal(cell.cellId)}] = scope => ${emitCsharpExpression(expression.from).expression},`);
    }
    push("    };", "");
    push("    private static readonly Dictionary<string, Func<Dictionary<string, JsonNode?>, JsonNode?>> EdgeExpressions = new(StringComparer.Ordinal)");
    push("    {");
    for (const binding of options.edgeBindings.filter((candidate) => candidate.kind === "expression")) {
      push(`        [${literal(binding.bindingAuthorityId)}] = scope => ${binding.expression},`);
    }
    push("    };", "");
    push("    private static readonly Dictionary<string, JsonNode?> DeclarativeOutputs = new(StringComparer.Ordinal)");
    push("    {");
    for (const binding of options.edgeBindings.filter((candidate) => candidate.kind === "declarative-output")) {
      push(`        [${literal(binding.bindingAuthorityId)}] = Sfx.ParseLiteral(${literal(json(binding.output))}),`);
    }
    push("    };", "");
    push(indentBlock(csharpExpressionPrelude(), "    "));
    push("");
    push(indentBlock(this.renderExecutionRuntime(), "    "));
    push("}");
    return `${lines.join("\n")}\n`;
  }

  private renderExecutionRuntime(): string {
    return `public sealed class ExecuteOptions
{
    public JsonObject? PortOutcomes { get; init; }
    public JsonObject? GraphOutcomes { get; init; }
    public JsonObject? GraphOutcomeCatalog { get; init; }
    public GovernedEffectContext? EffectContext { get; init; }
    public string? RootExecutionId { get; init; }
    public CancellationToken CancellationToken { get; init; }
}

public static async Task<JsonObject> ExecuteAsync(JsonNode? input, ExecuteOptions? options = null)
{
    options ??= new ExecuteOptions();
    var effectContext = options.EffectContext ?? new GovernedEffectContext();
    var occurrenceByCell = new Dictionary<string, int>(StringComparer.Ordinal);
    var fixtureOccurrence = new Dictionary<string, int>(StringComparer.Ordinal);

    GraphBindingProjector projectBinding = (bindingAuthorityId, value, cancellationToken) =>
    {
        if (EdgeExpressions.TryGetValue(bindingAuthorityId, out var evaluate))
        {
            var scope = new Dictionary<string, JsonNode?>(StringComparer.Ordinal)
            {
                ["input"] = value,
                ["root"] = input
            };
            return ValueTask.FromResult(evaluate(scope));
        }
        if (DeclarativeOutputs.TryGetValue(bindingAuthorityId, out var output))
            return ValueTask.FromResult(output?.DeepClone());
        throw new InvalidOperationException("EDGE_BINDING_REALIZATION_MISSING: '" + bindingAuthorityId + "'.");
    };

    var providers = new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
    {
        [SemanticValueProfileId] = (value, context, cancellationToken) =>
            ValueTask.FromResult(InvokeSemanticValue(value, context, occurrenceByCell, fixtureOccurrence, options)),
        [PlatformEffectProfileId] = CreateEffectProvider(effectContext, options, fixtureOccurrence)
    };

    var admission = ContractCatalog["contracts"] is JsonObject contracts && contracts.Count > 0
        ? new SemanticContractCatalogAdmission(ContractCatalog)
        : null;
    try
    {
        var scheduler = new SemanticExecutionGraphScheduler(
            Plan,
            providers,
            projectBinding,
            admission is null ? null : admission.AdmitsAsync);
        var graphResult = await scheduler.ExecuteAsync(input, options.RootExecutionId, options.CancellationToken);
        return ComposeExecution(graphResult);
    }
    finally
    {
        admission?.Dispose();
    }
}

private static GraphProviderOutcome? TryResolveFixtureOutcome(
    JsonNode? input,
    GraphExecutionContext context,
    Dictionary<string, int> fixtureOccurrence,
    ExecuteOptions options)
{
    var scenarioId = TerminalCells.TryGetValue(context.CellId, out var foundScenario) ? foundScenario : null;
    var configuration = context.Configuration;
    var cell = CellsById.TryGetValue(context.CellId, out var foundCell) ? foundCell : null;
    var portId = configuration?["kind"]?.GetValue<string>() == "invoke-port" && configuration["portId"] is JsonValue portValue
        ? portValue.GetValue<string>()
        : cell is null ? null : cell["semanticAddress"]!.GetValue<string>().Split("#/")[0];
    JsonNode? declared = null;
    if (scenarioId is not null && options.GraphOutcomes is not null && options.GraphOutcomes[scenarioId] is JsonNode graphDeclared)
    {
        declared = graphDeclared;
    }
    else if (portId is not null && options.PortOutcomes is not null && options.PortOutcomes[portId] is JsonNode portDeclared)
    {
        declared = new JsonObject { ["outcomeValue"] = FixturePortOutput(portId, portDeclared, input) };
    }
    if (declared is null) return null;
    var occurrenceKey = scenarioId ?? portId ?? context.CellId;
    var occurrence = fixtureOccurrence.TryGetValue(occurrenceKey, out var currentOccurrence) ? currentOccurrence : 0;
    fixtureOccurrence[occurrenceKey] = occurrence + 1;
    var selected = declared is JsonArray declaredArray
        ? declaredArray[Math.Min(occurrence, declaredArray.Count - 1)]
        : declared;
    if (selected is not JsonObject selectedObject)
        throw new InvalidOperationException("FIXTURE_GRAPH_OUTCOME_INVALID: '" + occurrenceKey + "'.");
    JsonNode? referencedValue = null;
    if (selectedObject["outcomeRef"] is JsonValue outcomeRefValue)
    {
        var outcomeRef = outcomeRefValue.GetValue<string>();
        referencedValue = options.GraphOutcomeCatalog?[outcomeRef];
        if (referencedValue is null)
            throw new InvalidOperationException("FIXTURE_GRAPH_OUTCOME_REFERENCE_MISSING: '" + outcomeRef + "'.");
    }
    var outcomeVariant = selectedObject["outcomeVariant"]?.GetValue<string>();
    var fixtureValue = ResolveFixtureGraphValue(
        selectedObject["outcomeValue"]?.DeepClone()
            ?? referencedValue?.DeepClone()
            ?? WithOutcomeVariant(input, outcomeVariant)?.DeepClone(),
        options.GraphOutcomeCatalog ?? new JsonObject());
    var outcomeDisposition = selectedObject["disposition"]?.GetValue<string>() ?? "completed";
    return new GraphProviderOutcome(fixtureValue?.DeepClone(), outcomeVariant, outcomeDisposition);
}

private static GraphProviderOutcome InvokeSemanticValue(
    JsonNode? input,
    GraphExecutionContext context,
    Dictionary<string, int> occurrenceByCell,
    Dictionary<string, int> fixtureOccurrence,
    ExecuteOptions options)
{
    var fixtureOutcome = TryResolveFixtureOutcome(input, context, fixtureOccurrence, options);
    if (fixtureOutcome is not null) return fixtureOutcome;
    var configuration = context.Configuration;
    var cell = CellsById.TryGetValue(context.CellId, out var foundCell) ? foundCell : null;
    var bindingConfiguration = configuration?["binding"]?["configuration"] as JsonObject;
    var expression = bindingConfiguration?["expression"] as JsonObject
        ?? (configuration is not null && configuration["op"] is JsonValue ? configuration : null);
    if (expression is not null && expression["op"] is JsonValue)
    {
        if (!PureCells.TryGetValue(context.CellId, out var evaluate))
            throw new InvalidOperationException("CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '" + expression["op"]!.GetValue<string>() + "'");
        var transformationInput = context.DecompositionInput ?? input;
        var scope = new Dictionary<string, JsonNode?>(StringComparer.Ordinal)
        {
            ["input"] = transformationInput,
            ["root"] = context.RootInput ?? transformationInput
        };
        JsonNode? outcomeValue;
        try
        {
            outcomeValue = evaluate(scope);
        }
        catch
        {
            return new GraphProviderOutcome(input?.DeepClone(), "VALUE");
        }
        if (CollectionOperators.Contains(expression["op"]!.GetValue<string>()))
        {
            var occurrence = occurrenceByCell.TryGetValue(context.CellId, out var currentOccurrence) ? currentOccurrence : 0;
            occurrenceByCell[context.CellId] = occurrence + 1;
            JsonNode? source = null;
            try
            {
                if (CollectionSources.TryGetValue(context.CellId, out var sourceEvaluate)) source = sourceEvaluate(scope);
            }
            catch
            {
                source = null;
            }
            var iterations = source is JsonArray sourceArray ? sourceArray.Count : 0;
            return new GraphProviderOutcome(outcomeValue, occurrence < iterations ? "CONTINUE" : "STOP");
        }
        return new GraphProviderOutcome(outcomeValue);
    }
    if (configuration?["kind"]?.GetValue<string>() == "invoke-port" && configuration["binding"] is JsonObject sourceBinding)
    {
        var platformCapabilityId = sourceBinding["platformCapabilityId"]?.GetValue<string>() ?? "";
        var sourceConfiguration = sourceBinding["configuration"] as JsonObject ?? new JsonObject();
        if (platformCapabilityId == "sda-declarative-value-port.v1")
            return new GraphProviderOutcome(sourceConfiguration["outcome"]?.DeepClone());
        throw new InvalidOperationException("MISSING_SDA_PLATFORM_CAPABILITY: '" + platformCapabilityId + "'");
    }
    if (cell?["execution"]?["authorityId"]?.GetValue<string>() == "mechanic:identity.v1")
        return new GraphProviderOutcome(input?.DeepClone(), "VALUE");
    throw new InvalidOperationException("UNDECLARED_EXECUTION_MECHANIC: '" + context.CellId + "'.");
}

private static GraphProvider CreateEffectProvider(
    GovernedEffectContext effectContext,
    ExecuteOptions options,
    Dictionary<string, int> fixtureOccurrence) =>
    async (input, context, cancellationToken) =>
    {
        var fixtureOutcome = TryResolveFixtureOutcome(input, context, fixtureOccurrence, options);
        if (fixtureOutcome is not null) return fixtureOutcome;
        var binding = context.Configuration?["binding"] as JsonObject;
        var configuration = binding?["configuration"] as JsonObject ?? context.Configuration ?? new JsonObject();
        var mechanicId = binding?["platformCapabilityId"]?.GetValue<string>() ?? string.Empty;
        if (configuration["invocationCondition"] is JsonObject condition)
        {
            if (condition["path"] is not JsonValue conditionPath
                || !condition.ContainsKey("equals")
                || condition["whenFalse"]?.GetValue<string>() != "preserve-carrier")
                throw new InvalidOperationException("DIRECT_PROVIDER_INVOCATION_CONDITION_INVALID");
            if (!JsonNode.DeepEquals(Sfx.ValueAt(input, conditionPath.GetValue<string>()), condition["equals"]))
                return new GraphProviderOutcome(input?.DeepClone());
        }
        if (configuration["requestPath"] is not null || configuration["resultPath"] is not null)
        {
            if (configuration["requestPath"] is not JsonValue requestPathValue || configuration["resultPath"] is not JsonValue resultPathValue)
                throw new InvalidOperationException("DIRECT_PROVIDER_CARRIER_BINDING_INVALID");
            var request = Sfx.ValueAt(input, requestPathValue.GetValue<string>());
            if (request is null)
                throw new InvalidOperationException("DIRECT_PROVIDER_REQUEST_PATH_MISSING: '" + requestPathValue.GetValue<string>() + "'");
            var bound = await GovernedEffectPorts.DispatchAsync(
                mechanicId, configuration, request, context, null, cancellationToken, effectContext);
            return new GraphProviderOutcome(BindValueAt(input, resultPathValue.GetValue<string>(), bound));
        }
        var outcome = await GovernedEffectPorts.DispatchAsync(
            mechanicId, configuration, input, context, null, cancellationToken, effectContext);
        return new GraphProviderOutcome(outcome);
    };

private static JsonNode? BindValueAt(JsonNode? source, string dottedPath, JsonNode? value)
{
    var segments = dottedPath.Split('.', StringSplitOptions.RemoveEmptyEntries);
    if (segments.Length == 0) throw new InvalidOperationException("PROJECTED_CAPABILITY_RESULT_PATH_MISSING");
    if (segments.Any(segment => segment is "__proto__" or "prototype" or "constructor"))
        throw new InvalidOperationException("PROJECTED_CAPABILITY_RESULT_PATH_INVALID: '" + dottedPath + "'");
    var result = source?.DeepClone() ?? new JsonObject();
    var target = result;
    foreach (var segment in segments.Take(segments.Length - 1))
    {
        if (target[segment] is JsonObject existing)
        {
            target = existing;
        }
        else if (target[segment] is null)
        {
            var created = new JsonObject();
            target[segment] = created;
            target = created;
        }
        else
        {
            throw new InvalidOperationException("PROJECTED_CAPABILITY_RESULT_PATH_INVALID: '" + dottedPath + "'");
        }
    }
    target[segments[^1]] = value?.DeepClone();
    return result;
}

private static JsonNode? FixturePortOutput(string portId, JsonNode declared, JsonNode? input)
{
    var selected = declared is JsonObject declaredObject && declaredObject["byCarrierType"] is JsonObject byCarrierType
        ? (input is JsonObject inputObject && inputObject["carrierType"] is JsonValue carrierValue
            ? byCarrierType[carrierValue.GetValue<string>()] ?? declared
            : declared)
        : declared;
    if (selected is not JsonObject selectedObject)
        throw new InvalidOperationException("FIXTURE_PORT_OUTCOME_INVALID: '" + portId + "'.");
    if (selectedObject["status"]?.GetValue<string>() == "FAILURE")
    {
        var errorCode = selectedObject["error"]?["code"]?.GetValue<string>();
        throw new InvalidOperationException(errorCode ?? ("FIXTURE_PORT_FAILURE: '" + portId + "'."));
    }
    if (selectedObject.ContainsKey("output")) return selectedObject["output"]?.DeepClone();
    if (!selectedObject.ContainsKey("status")) return selectedObject.DeepClone();
    throw new InvalidOperationException("FIXTURE_PORT_OUTPUT_MISSING: '" + portId + "'.");
}

private static JsonNode? ResolveFixtureGraphValue(JsonNode? value, JsonObject catalog, List<string>? stack = null)
{
    stack ??= new List<string>();
    if (value is JsonArray array)
    {
        var result = new JsonArray();
        foreach (var item in array) result.Add(ResolveFixtureGraphValue(item, catalog, stack));
        return result;
    }
    if (value is JsonObject target)
    {
        if (target.Count == 1 && target["$fixtureRef"] is JsonValue referenceValue)
        {
            var reference = referenceValue.GetValue<string>();
            if (!catalog.ContainsKey(reference))
                throw new InvalidOperationException("FIXTURE_GRAPH_OUTCOME_REFERENCE_MISSING: '" + reference + "'.");
            if (stack.Contains(reference))
                throw new InvalidOperationException("FIXTURE_GRAPH_OUTCOME_REFERENCE_CYCLE: '" + string.Join(" -> ", stack.Append(reference)) + "'.");
            var next = new List<string>(stack) { reference };
            return ResolveFixtureGraphValue(catalog[reference]?.DeepClone(), catalog, next);
        }
        var resolved = new JsonObject();
        foreach (var field in target) resolved[field.Key] = ResolveFixtureGraphValue(field.Value, catalog, stack);
        return resolved;
    }
    return value?.DeepClone();
}

private static JsonNode? WithOutcomeVariant(JsonNode? input, string? outcomeVariant)
{
    if (input is not JsonObject source) return input;
    var clone = source.DeepClone().AsObject();
    if (outcomeVariant is not null) clone["outcomeVariant"] = outcomeVariant;
    return clone;
}

private static JsonObject ComposeExecution(JsonObject graphResult)
{
    var executions = new JsonArray();
    foreach (var item in graphResult["cellTestimony"]!.AsArray())
    {
        if (item?["cellAltitude"]?.GetValue<string>() != "scenario") continue;
        var cellId = item["cellId"]!.GetValue<string>();
        executions.Add(new JsonObject
        {
            ["executionId"] = item["cellExecutionId"]?.DeepClone(),
            ["rootExecutionId"] = graphResult["rootExecutionId"]?.DeepClone(),
            ["parentExecutionId"] = null,
            ["scenarioId"] = ScenarioIdForCell(cellId),
            ["disposition"] = item["disposition"]?.DeepClone(),
            ["outcome"] = null
        });
    }
    var disposition = graphResult["disposition"]!.GetValue<string>();
    return new JsonObject
    {
        ["disposition"] = disposition == "completed" ? "terminated" : disposition,
        ["outcome"] = graphResult["outcome"]?.DeepClone(),
        ["outcomeVariant"] = graphResult["outcomeVariant"]?.DeepClone(),
        ["executions"] = executions,
        ["observations"] = new JsonArray(),
        ["graphExecution"] = graphResult.DeepClone()
    };
}

private static string? ScenarioIdForCell(string cellId)
{
    var cell = CellsById.TryGetValue(cellId, out var found) ? found : null;
    while (cell is not null && cell["altitude"]?.GetValue<string>() != "scenario")
    {
        cell = cell["parentCellId"] is JsonValue parentValue && CellsById.TryGetValue(parentValue.GetValue<string>(), out var parent)
            ? parent : null;
    }
    if (cell is null) return null;
    var segments = cell["semanticAddress"]!.GetValue<string>().Split("/scenario/");
    return segments[^1];
}

private static Dictionary<string, JsonObject> BuildCellsById()
{
    var map = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
    foreach (var cell in CanonicalGraph["cells"]!.AsArray())
        map[cell!["cellId"]!.GetValue<string>()] = cell.AsObject();
    return map;
}

private static Dictionary<string, string> FixtureTerminalCells(JsonObject graph)
{
    var decompositionByParent = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
    foreach (var item in graph["decompositions"]!.AsArray())
        decompositionByParent[item!["parentCellId"]!.GetValue<string>()] = item.AsObject();
    var result = new Dictionary<string, string>(StringComparer.Ordinal);
    foreach (var node in graph["cells"]!.AsArray())
    {
        var cell = node!.AsObject();
        if (cell["altitude"]?.GetValue<string>() != "scenario") continue;
        var cellId = cell["cellId"]!.GetValue<string>();
        var decomposition = decompositionByParent.TryGetValue(cellId, out var found) ? found : null;
        var exits = decomposition?["exitCellIds"] as JsonArray;
        var cursor = exits is not null && exits.Count > 0 ? exits[^1]!.GetValue<string>() : cellId;
        var scenarioId = ScenarioIdForCell(cellId);
        if (scenarioId is not null) result[cursor] = scenarioId;
    }
    return result;
}

public static Task<JsonObject> RunFixtureAsync(string fixtureId, ExecuteOptions? options = null)
{
    options ??= new ExecuteOptions();
    var fixture = Fixtures["fixtures"] is JsonArray fixtures
        ? fixtures.Select(node => node!.AsObject())
            .FirstOrDefault(candidate => candidate["fixtureId"]?.GetValue<string>() == fixtureId)
        : null;
    if (fixture is null) throw new InvalidOperationException("UNKNOWN_PROJECTED_FIXTURE: '" + fixtureId + "'.");
    var graphOutcomeCatalog = MergeObjects(Fixtures["graphOutcomeCatalog"] as JsonObject, fixture["graphOutcomeCatalog"] as JsonObject);
    var portOutcomes = MergeObjects(Fixtures["portOutcomes"] as JsonObject, fixture["portOutcomes"] as JsonObject);
    var input = ResolveFixtureGraphValue(fixture["input"], graphOutcomeCatalog);
    return ExecuteAsync(input, new ExecuteOptions
    {
        PortOutcomes = portOutcomes,
        GraphOutcomes = fixture["graphOutcomes"] as JsonObject,
        GraphOutcomeCatalog = graphOutcomeCatalog,
        EffectContext = options.EffectContext,
        RootExecutionId = options.RootExecutionId,
        CancellationToken = options.CancellationToken
    });
}

private static JsonObject MergeObjects(JsonObject? first, JsonObject? second)
{
    var result = new JsonObject();
    if (first is not null) foreach (var field in first) result[field.Key] = field.Value?.DeepClone();
    if (second is not null) foreach (var field in second) result[field.Key] = field.Value?.DeepClone();
    return result;
}

public static JsonObject Conformance(JsonObject? observedExecution = null)
{
    var findings = new JsonArray();
    if (observedExecution?["graphExecution"] is JsonObject graphExecution
        && graphExecution["cellTestimony"] is JsonArray cellTestimony
        && graphExecution["edgeTestimony"] is JsonArray edgeTestimony)
    {
        var cellIds = new HashSet<string>(
            CanonicalGraph["cells"]!.AsArray().Select(cell => cell!["cellId"]!.GetValue<string>()), StringComparer.Ordinal);
        var edgeIds = new HashSet<string>(
            CanonicalGraph["edges"]!.AsArray().Select(edge => edge!["edgeId"]!.GetValue<string>()), StringComparer.Ordinal);
        foreach (var item in cellTestimony)
        {
            var cellId = item?["cellId"]?.GetValue<string>() ?? "";
            if (!cellIds.Contains(cellId)) findings.Add(Finding("UNEXPECTED_CELL_EXECUTED", cellId));
            if (CellsById.TryGetValue(cellId, out var cell) && cell["execution"]?["providerSlotId"] is not null
                && string.IsNullOrEmpty(item?["providerProfileId"]?.GetValue<string>()))
                findings.Add(Finding("PROVIDER_TESTIMONY_GAP", item?["cellExecutionId"]?.GetValue<string>() ?? ""));
        }
        foreach (var item in edgeTestimony)
        {
            var edgeId = item?["edgeId"]?.GetValue<string>() ?? "";
            if (!edgeIds.Contains(edgeId)) findings.Add(Finding("UNEXPECTED_EDGE_TRAVERSED", edgeId));
        }
    }
    else
    {
        findings.Add(Finding("EXECUTION_NOT_OBSERVED", "execution"));
    }
    var admitted = findings.Count == 0;
    var closures = new JsonObject();
    foreach (var closure in ConformanceClosures)
    {
        var closureId = closure!.GetValue<string>();
        closures[closureId] = new JsonObject
        {
            ["closureId"] = closureId,
            ["disposition"] = admitted ? "PASS" : "FAIL",
            ["findings"] = findings.DeepClone()
        };
    }
    return new JsonObject
    {
        ["queryId"] = "semantic-execution-graph-conformance",
        ["capabilityId"] = CapabilityId,
        ["closures"] = closures,
        ["platformMechanics"] = new JsonObject { ["disposition"] = "RESOLVED", ["resolutions"] = new JsonArray() },
        ["executableOrigin"] = "PROJECTED_ONLY",
        ["admissionDisposition"] = admitted ? "ADMITTED" : "REJECTED",
        ["findings"] = findings
    };
}

private static JsonObject Finding(string code, string subjectId) => new()
{
    ["code"] = code,
    ["subjectId"] = subjectId
};

public static async Task<int> RunCliAsync(string[] args)
{
    var argument = args.Length > 0 ? args[0] : (Console.IsInputRedirected ? Console.In.ReadToEnd().Trim() : "");
    if (argument.StartsWith("--fixture=", StringComparison.Ordinal))
    {
        var fixtureId = argument.Substring("--fixture=".Length);
        var result = await RunFixtureAsync(fixtureId);
        Console.WriteLine(result.ToJsonString(RelaxedJson));
        var fixture = Fixtures["fixtures"] is JsonArray fixtures
            ? fixtures.Select(node => node!.AsObject())
                .FirstOrDefault(candidate => candidate["fixtureId"]?.GetValue<string>() == fixtureId)
            : null;
        return fixture is not null
            && result["disposition"]?.GetValue<string>() == fixture["expected"]?["disposition"]?.GetValue<string>() ? 0 : 1;
    }
    if (argument.Length == 0) throw new InvalidOperationException("Expected canonical JSON input as one argument or on stdin.");
    JsonNode? parsed;
    try
    {
        parsed = JsonNode.Parse(argument);
    }
    catch (JsonException)
    {
        if (argument.StartsWith("{", StringComparison.Ordinal)
            || argument.StartsWith("[", StringComparison.Ordinal)
            || argument.StartsWith("\\"", StringComparison.Ordinal)) throw;
        parsed = JsonValue.Create(argument);
    }
    var execution = await ExecuteAsync(parsed);
    Console.WriteLine(execution.ToJsonString(RelaxedJson));
    var outcome = execution["outcome"] as JsonObject;
    var interfaceExit = outcome?["interfaceExitDisposition"]?.GetValue<string>();
    return execution["disposition"]?.GetValue<string>() != "terminated" || interfaceExit == "NONZERO" ? 1 : 0;
}`;
  }

  private renderCli(): string {
    return [
      "// GENERATED CAPABILITY CLI. Do not hand-edit.",
      "#nullable enable",
      "using Sda.ProjectedConsumer;",
      "",
      "return await ProjectedCapabilityExecution.RunCliAsync(args);",
      ""
    ].join("\n");
  }

  private renderProjectedTest(): string {
    return [
      "// GENERATED CAPABILITY PROJECTED TEST. Do not hand-edit.",
      "#nullable enable",
      "using System;",
      "using System.Collections.Generic;",
      "using System.Linq;",
      "using System.Text.Json.Nodes;",
      "using Sda.ProjectedConsumer;",
      "",
      "public static class CapabilityProjectedTest",
      "{",
      "    public static async Task<int> Main()",
      "    {",
      "        var failures = new List<string>();",
      "        var fixtures = ProjectedCapabilityExecution.Fixtures[\"fixtures\"] as JsonArray ?? new JsonArray();",
      "        foreach (var item in fixtures)",
      "        {",
      "            var fixture = item!.AsObject();",
      "            var fixtureId = fixture[\"fixtureId\"]!.GetValue<string>();",
      "            var expected = fixture[\"expected\"] as JsonObject ?? new JsonObject();",
      "            var result = await ProjectedCapabilityExecution.RunFixtureAsync(fixtureId);",
      "            var disposition = result[\"disposition\"]?.GetValue<string>();",
      "            if (expected[\"disposition\"]?.GetValue<string>() is string declaredDisposition && disposition != declaredDisposition)",
      "                failures.Add(fixtureId + \": disposition \" + disposition);",
      "            if (expected[\"outcomeVariant\"]?.GetValue<string>() is string declaredVariant",
      "                && result[\"outcomeVariant\"]?.GetValue<string>() != declaredVariant)",
      "                failures.Add(fixtureId + \": outcomeVariant \" + result[\"outcomeVariant\"]);",
      "            if (expected[\"scenarioSequence\"] is JsonArray expectedSequence)",
      "            {",
      "                var observedSequence = new JsonArray((result[\"executions\"] as JsonArray ?? new JsonArray())",
      "                    .Select(execution => (JsonNode?)(execution?[\"scenarioId\"]?.DeepClone() ?? null)).ToArray());",
      "                if (!JsonNode.DeepEquals(observedSequence, expectedSequence))",
      "                    failures.Add(fixtureId + \": scenarioSequence \" + observedSequence.ToJsonString());",
      "            }",
      "            var conformance = ProjectedCapabilityExecution.Conformance(result);",
      "            if (conformance[\"admissionDisposition\"]?.GetValue<string>() != \"ADMITTED\")",
      "                failures.Add(fixtureId + \": conformance \" + conformance[\"findings\"]?.ToJsonString());",
      "            Console.WriteLine(new JsonObject { [\"fixtureId\"] = fixtureId, [\"result\"] = result.DeepClone() }.ToJsonString());",
      "        }",
      "        if (failures.Count > 0)",
      "        {",
      "            Console.Error.WriteLine(string.Join(\"\\n\", failures));",
      "            return 1;",
      "        }",
      "        Console.WriteLine(\"PROJECTED_CAPABILITY_CONFORMS\");",
      "        return 0;",
      "    }",
      "}",
      ""
    ].join("\n");
  }

  private renderCliProject(adapterProjectRef: string): string {
    return [
      "<Project Sdk=\"Microsoft.NET.Sdk\">",
      "  <PropertyGroup>",
      "    <OutputType>Exe</OutputType>",
      "    <TargetFramework>net10.0</TargetFramework>",
      "    <ImplicitUsings>enable</ImplicitUsings>",
      "    <Nullable>enable</Nullable>",
      "    <EnableDefaultCompileItems>false</EnableDefaultCompileItems>",
      "    <AssemblyName>ProjectedConsumerCli</AssemblyName>",
      "  </PropertyGroup>",
      "  <ItemGroup>",
      "    <Compile Include=\"Program.generated.cs\" />",
      "    <Compile Include=\"ProjectedConsumerCli.generated.cs\" />",
      "  </ItemGroup>",
      "  <ItemGroup>",
      `    <ProjectReference Include="${adapterProjectRef}" />`,
      "  </ItemGroup>",
      "</Project>",
      ""
    ].join("\n");
  }

  private renderTestProject(adapterProjectRef: string): string {
    return [
      "<Project Sdk=\"Microsoft.NET.Sdk\">",
      "  <PropertyGroup>",
      "    <OutputType>Exe</OutputType>",
      "    <TargetFramework>net10.0</TargetFramework>",
      "    <ImplicitUsings>enable</ImplicitUsings>",
      "    <Nullable>enable</Nullable>",
      "    <EnableDefaultCompileItems>false</EnableDefaultCompileItems>",
      "    <AssemblyName>ProjectedConsumerTest</AssemblyName>",
      "  </PropertyGroup>",
      "  <ItemGroup>",
      "    <Compile Include=\"Program.generated.cs\" />",
      "    <Compile Include=\"Capability.projected.test.generated.cs\" />",
      "  </ItemGroup>",
      "  <ItemGroup>",
      `    <ProjectReference Include="${adapterProjectRef}" />`,
      "  </ItemGroup>",
      "</Project>",
      ""
    ].join("\n");
  }
}
