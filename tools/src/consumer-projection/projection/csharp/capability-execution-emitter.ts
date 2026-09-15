import fs from "node:fs";
import path from "node:path";
import type { ConsumerExecutionEmbodimentPlanV3 } from "@sda/semantic-execution-graph-resolver";
import { sha256 } from "../../../primitives/sha256.js";
import type { ConsumerProjectionPlanFile } from "../../model/consumer-projection-plan.js";
import type { ConsumerInterfaceAuthority, JsonRecord } from "../../model/consumer-workspace-facts.js";
import type { CompiledOperation } from "../../../projection/model/execution-pattern.js";
import { bindCapabilityExecution } from "../pattern-binder.js";
import { csharpExpressionPrelude, emitCsharpExpression } from "./expression-emitter.js";
import type { CsharpMechanicRegistry } from "./mechanic-registry.js";

const PATTERN_REGISTRATION_MODULE_SUFFIX = "Graph/ExecutionPatternResolvers.cs";
const CSHARP_REGISTRY_AUTHORITY = "kernel/semantic-authority/consumer/csharp-mechanic-registry.authority.v1.json";

function loadPatternRegistrations(repositoryRoot: string): readonly JsonRecord[] {
  const authority = JSON.parse(fs.readFileSync(path.join(repositoryRoot, CSHARP_REGISTRY_AUTHORITY), "utf8")) as JsonRecord;
  const rows = Array.isArray(authority.executionPatterns) ? authority.executionPatterns : [];
  return Object.freeze(rows.map((row) => {
    if (row === null || typeof row !== "object" || Array.isArray(row)) {
      throw new Error("CAPABILITY_PROJECTION_MECHANIC_REGISTRY_INVALID_EXECUTION_PATTERN");
    }
    return row as JsonRecord;
  }));
}

export interface CsharpCapabilityExecutionEmitterInput {
  readonly repositoryRoot: string;
  readonly workspaceRoot: string;
  readonly plan: ConsumerExecutionEmbodimentPlanV3;
  readonly registry: CsharpMechanicRegistry;
  readonly fixtures: JsonRecord;
  readonly interfaceAuthority: ConsumerInterfaceAuthority;
  readonly sourcePointers: readonly string[];
}

interface RuntimeOperation {
  readonly operationIndex: number | null;
  readonly operationId: string;
  readonly cellId: string;
  readonly altitude: string;
  readonly mechanicId: string;
  readonly providerProfileId: string | null;
  readonly providerModule: string | null;
  readonly providerExport: string | null;
  readonly portModule: string | null;
  readonly portExport: string | null;
  readonly invocation: string | null;
  readonly effectClassification: string | null;
  readonly sourceUnit: string | null;
  readonly portId: string | null;
  readonly providerSlotId: string | null;
  readonly resultVariants: readonly string[];
  readonly inputContractId: string | null;
  readonly outcomeContractId: string | null;
  readonly expression: unknown;
  readonly configuration: unknown;
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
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

function uniqueSorted(values: readonly string[]): readonly string[] {
  return Object.freeze([...new Set(values)].sort((left, right) => left.localeCompare(right)));
}

function expressionOf(operation: CompiledOperation): JsonRecord | null {
  const expression = classify(operation.expression);
  return expression && typeof expression.op === "string" ? expression : null;
}

function dispatchConfiguration(operation: CompiledOperation): unknown {
  const configuration = classify(operation.configuration);
  const binding = classify(configuration?.binding);
  return classify(binding?.configuration) ?? configuration ?? {};
}

function rawVariants(cell: JsonRecord): readonly string[] {
  const outcome = classify(cell.outcome);
  const variants = outcome && Array.isArray(outcome.variants)
    ? outcome.variants.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];
  return Object.freeze([...variants]);
}

function scenarioIdOf(cell: JsonRecord): string {
  const semanticAddress = typeof cell.semanticAddress === "string" ? cell.semanticAddress : "";
  const segments = semanticAddress.split("/scenario/");
  const raw = segments.length > 1 ? segments[segments.length - 1]! : String(cell.cellId ?? "");
  const normalized = raw
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, ".")
    .replace(/^[._:-]+/, "")
    .replace(/[._:-]+$/, "");
  return (normalized.length > 0 ? normalized : "value").slice(0, 200);
}

export class CsharpCapabilityExecutionEmitter {
  emit(input: CsharpCapabilityExecutionEmitterInput): readonly ConsumerProjectionPlanFile[] {
    const { plan, registry } = input;
    const bound = bindCapabilityExecution(plan as unknown as JsonRecord, { target: "csharp", registry });
    const graph = plan.canonicalGraph;

    const authorityPointers = uniqueSorted([
      ...(graph.authority.sourceRefs ?? []),
      ...input.sourcePointers
    ]);
    const sourcePointerFallback = authorityPointers.length > 0 ? authorityPointers : [`capability:${plan.capabilityId}`];
    const executionPointers = uniqueSorted([
      ...authorityPointers,
      ...Object.values(plan.sourceMap).flat()
    ]);

    const registrations = loadPatternRegistrations(input.repositoryRoot);
    for (const pattern of bound.patternCatalog.patterns) {
      const registration = registrations.find((candidate) => candidate.patternType === pattern.patternType);
      if (!registration || registration.mode !== "execute") {
        throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '${pattern.patternType}'`);
      }
      const providerModule = String(registration.providerModule ?? "");
      const providerExport = String(registration.providerExport ?? "");
      if (!providerModule.endsWith(PATTERN_REGISTRATION_MODULE_SUFFIX) || !providerExport.startsWith("Execute")) {
        throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '${pattern.patternType}'`);
      }
      if (!fs.existsSync(path.join(input.repositoryRoot, registry.providerModuleRoot, providerModule))) {
        throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '${pattern.patternType}'`);
      }
    }

    const compiled: { readonly index: number; readonly expression: string }[] = [];
    const canonicalCellById = new Map(graph.cells.map((cell) => [cell.cellId, cell as unknown as JsonRecord] as const));
    const operations: RuntimeOperation[] = bound.operations.map((operation) => {
      const expression = expressionOf(operation);
      let operationIndex: number | null = null;
      if (expression) {
        operationIndex = compiled.length;
        compiled.push({ index: operationIndex, expression: emitCsharpExpression(expression).expression });
      }
      const cell = canonicalCellById.get(operation.cellId);
      const cellInput = cell ? classify(cell.input) : null;
      const cellOutcome = cell ? classify(cell.outcome) : null;
      const inputContractId = cellInput && typeof cellInput.contractId === "string" ? cellInput.contractId : null;
      const outcomeContractId = cellOutcome && typeof cellOutcome.contractId === "string" ? cellOutcome.contractId : null;
      return Object.freeze({
        operationIndex,
        operationId: operation.operationId,
        cellId: operation.cellId,
        altitude: operation.altitude,
        mechanicId: operation.mechanicId,
        providerProfileId: operation.providerProfileId ?? null,
        providerModule: operation.providerModule ?? null,
        providerExport: operation.providerExport ?? null,
        portModule: operation.portModule ?? null,
        portExport: operation.portExport ?? null,
        invocation: operation.invocation ?? null,
        effectClassification: operation.effectClassification ?? null,
        sourceUnit: operation.sourceUnit ?? null,
        portId: operation.portId ?? null,
        providerSlotId: operation.providerSlotId ?? null,
        resultVariants: operation.resultVariants ?? [],
        inputContractId,
        outcomeContractId,
        expression: expression ?? null,
        configuration: expression ? null : dispatchConfiguration(operation)
      });
    });

    const scenarioVariants: Record<string, readonly string[]> = {};
    for (const cell of graph.cells) {
      if (cell.altitude !== "scenario") continue;
      scenarioVariants[scenarioIdOf(cell as unknown as JsonRecord)] = rawVariants(cell as unknown as JsonRecord);
    }

    const operationDocument = {
      operationCatalogType: "execution-operation-catalog.v1",
      capabilityId: plan.capabilityId,
      canonicalGraphDigest: plan.canonicalGraphDigest,
      realizedGraphDigest: plan.realizedGraphDigest,
      scenarioVariants,
      conformanceClosures: plan.conformanceClosures,
      operations
    };
    const patternDocument = {
      catalogType: "execution-pattern-catalog.v1",
      patterns: bound.patternCatalog.patterns,
      resolvers: registrations
    };

    const adapterProjectRef = path.relative(
      path.join(input.workspaceRoot, "projected", "csharp"),
      path.join(input.repositoryRoot, "languages", "csharp", "src", "ScenarioKernel.Adapters", "ScenarioKernel.Adapters.csproj")
    ).replaceAll("/", "\\");

    return Object.freeze([
      entry("csharp/capability-carrier.json", json(bound.carrier), executionPointers),
      entry("csharp/capability-contracts.json", json(plan.contractCatalog ?? {}), executionPointers),
      entry("csharp/capability-bindings.json", json(plan.bindingAuthorities ?? []), executionPointers),
      entry("csharp/execution-patterns.json", json(patternDocument), executionPointers),
      entry("csharp/execution-operations.json", json(operationDocument), executionPointers),
      entry("csharp/capability-fixtures.json", json(input.fixtures), executionPointers),
      entry("csharp/CapabilityOperations.generated.cs", this.renderOperations(plan, compiled), executionPointers),
      entry("csharp/Program.generated.cs", this.renderExecutionBody(plan, registrations), executionPointers),
      entry("csharp/ProjectedConsumerCli.generated.cs", this.renderCli(), sourcePointerFallback),
      entry("csharp/Capability.projected.test.generated.cs", this.renderProjectedTest(), sourcePointerFallback),
      entry("csharp/ProjectedConsumerCli.generated.csproj", this.renderCliProject(adapterProjectRef), sourcePointerFallback),
      entry("csharp/ProjectedConsumerTest.generated.csproj", this.renderTestProject(adapterProjectRef), sourcePointerFallback)
    ].sort((left, right) => left.relativePath.localeCompare(right.relativePath)));
  }

  private renderOperations(plan: ConsumerExecutionEmbodimentPlanV3,
      compiled: readonly { readonly index: number; readonly expression: string }[]): string {
    const lines: string[] = [
      "// GENERATED CAPABILITY OPERATIONS. Do not hand-edit.",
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
      "",
      "namespace Sda.ProjectedConsumer;",
      "",
      csharpExpressionPrelude("public").trimEnd(),
      "",
      "public static class CapabilityOperations",
      "{",
      "    public static JsonNode? Invoke(int operationIndex, Dictionary<string, JsonNode?> scope) => operationIndex switch",
      "    {"
    ];
    for (const operation of compiled) {
      lines.push(`        ${operation.index} => Operation${operation.index}(scope),`);
    }
    lines.push(
      '        _ => throw new InvalidOperationException("CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: operation index " + operationIndex)',
      "    };",
      ""
    );
    for (const operation of compiled) {
      lines.push(`    private static JsonNode? Operation${operation.index}(Dictionary<string, JsonNode?> scope) => ${operation.expression};`, "");
    }
    lines.push("}", "");
    return lines.join("\n");
  }

  private renderExecutionBody(plan: ConsumerExecutionEmbodimentPlanV3,
      registrations: readonly JsonRecord[]): string {
    const patternCases = registrations
      .filter((registration) => registration.mode === "execute")
      .map((registration) => `        ${literal(registration.patternType)} => ExecutionPatternResolvers.${String(registration.providerExport)}(pattern, input, context),`)
      .join("\n");
    return `// GENERATED CAPABILITY EXECUTION BODY. Do not hand-edit.
// canonicalGraphDigest: ${plan.canonicalGraphDigest}
// realizedGraphDigest: ${plan.realizedGraphDigest}
#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Adapters.Schema;

namespace Sda.ProjectedConsumer;

public sealed class ExecuteOptions
{
    public JsonObject? PortOutcomes { get; init; }
    public JsonObject? GraphOutcomes { get; init; }
    public JsonObject? GraphOutcomeCatalog { get; init; }
    public GovernedEffectContext? EffectContext { get; init; }
    public string? RootExecutionId { get; init; }
    public CancellationToken CancellationToken { get; init; }
}

public static class ProjectedCapabilityExecution
{
    private static readonly JsonSerializerOptions RelaxedJson = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };
    private static readonly JsonObject Carrier = LoadDocument("capability-carrier.json");
    private static readonly JsonObject PatternDocument = LoadDocument("execution-patterns.json");
    private static readonly JsonObject OperationDocument = LoadDocument("execution-operations.json");
    private static readonly JsonObject ContractDocument = LoadDocument("capability-contracts.json");
    private static readonly JsonArray BindingDocument = LoadArray("capability-bindings.json");
    public static readonly JsonObject Fixtures = LoadDocument("capability-fixtures.json");
    public static readonly string CapabilityId = OperationDocument["capabilityId"]!.GetValue<string>();
    public static readonly string CanonicalGraphDigest = OperationDocument["canonicalGraphDigest"]!.GetValue<string>();
    public static readonly string RealizedGraphDigest = OperationDocument["realizedGraphDigest"]!.GetValue<string>();
    private static readonly JsonObject Projection = SelectProjection();
    private static readonly string ProjectionScenarioId = Projection["parentScenarioId"]!.GetValue<string>();
    private static readonly Dictionary<string, JsonObject> ProjectionCells = BuildProjectionCells();
    private static readonly Dictionary<string, JsonObject> OperationsByCell = BuildOperationsByCell();
    private static readonly HashSet<string> GroupPatternTypes = new(StringComparer.Ordinal)
    {
        "selection", "broadcast", "join", "recurrence", "failure", "cancellation"
    };
    private static readonly Dictionary<string, JsonObject> PatternsByEntry = BuildPatternsByEntry();
    private static readonly Dictionary<string, JsonObject> PatternsByGroupId = BuildPatternsByGroupId();
    private static readonly Dictionary<string, JsonObject> BindingsByAuthority = BuildBindingsByAuthority();
    private static readonly Dictionary<string, List<JsonObject>> RoutesByFrom = BuildRoutes();
    private static readonly Dictionary<string, Dictionary<string, List<JsonObject>>> GroupsByFrom = BuildRouteGroups();
    private static readonly Dictionary<string, IReadOnlyList<string>> ScenarioVariants = BuildScenarioVariants();
    private static readonly JsonArray ConformanceClosures = OperationDocument["conformanceClosures"] as JsonArray ?? new JsonArray();
    private static readonly string? TerminalCellId = ComputeTerminalCellId();

    private static JsonObject LoadDocument(string name) =>
        JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, name)))!.AsObject();

    private static JsonArray LoadArray(string name) =>
        JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, name))) as JsonArray ?? new JsonArray();

    private static JsonObject SelectProjection()
    {
        var projections = Carrier["eventExecutionProjections"]!.AsArray();
        var scenarioCells = Carrier["scenarioCells"] as JsonArray;
        var scenarioId = scenarioCells is { Count: > 0 } ? scenarioCells[0]!["scenarioId"]!.GetValue<string>() : null;
        foreach (var node in projections)
        {
            var projection = node!.AsObject();
            if (scenarioId is null || string.Equals(projection["parentScenarioId"]!.GetValue<string>(), scenarioId, StringComparison.Ordinal))
                return projection;
        }
        throw new InvalidOperationException("PROJECTED_CAPABILITY_PROJECTION_MISSING");
    }

    private static Dictionary<string, JsonObject> BuildProjectionCells()
    {
        var map = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var node in Projection["cells"]!.AsArray())
        {
            var cell = node!.AsObject();
            map[cell["cellId"]!.GetValue<string>()] = cell;
        }
        return map;
    }

    private static Dictionary<string, JsonObject> BuildOperationsByCell()
    {
        var map = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var node in OperationDocument["operations"]!.AsArray())
        {
            var operation = node!.AsObject();
            var cellId = operation["cellId"]!.GetValue<string>();
            if (!map.TryGetValue(cellId, out var existing) || existing["expression"] is null)
                map[cellId] = operation;
        }
        return map;
    }

    private static Dictionary<string, JsonObject> BuildPatternsByEntry()
    {
        var map = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var node in PatternDocument["patterns"]!.AsArray())
        {
            var pattern = node!.AsObject();
            if (GroupPatternTypes.Contains(pattern["patternType"]?.GetValue<string>() ?? string.Empty)) continue;
            var participants = pattern["participantCellIds"]!.AsArray();
            if (participants.Count == 0) continue;
            var entry = participants[0]!.GetValue<string>();
            if (!map.ContainsKey(entry)) map[entry] = pattern;
        }
        return map;
    }

    private static Dictionary<string, JsonObject> BuildPatternsByGroupId()
    {
        var map = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var node in PatternDocument["patterns"]!.AsArray())
        {
            var pattern = node!.AsObject();
            var patternId = pattern["patternId"]?.GetValue<string>();
            if (!string.IsNullOrEmpty(patternId)) map[patternId!] = pattern;
        }
        return map;
    }

    private static Dictionary<string, JsonObject> BuildBindingsByAuthority()
    {
        var map = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var node in BindingDocument)
        {
            if (node is not JsonObject authority) continue;
            var authorityId = authority["id"]?.GetValue<string>();
            if (!string.IsNullOrEmpty(authorityId)) map[SemanticId(authorityId!)] = authority;
        }
        return map;
    }

    private static Dictionary<string, List<JsonObject>> BuildRoutes()
    {
        var map = new Dictionary<string, List<JsonObject>>(StringComparer.Ordinal);
        foreach (var node in Projection["routes"]!.AsArray())
        {
            var route = node!.AsObject();
            var from = route["fromCellId"]!.GetValue<string>();
            if (!map.TryGetValue(from, out var routes)) map[from] = routes = [];
            routes.Add(route);
        }
        foreach (var routes in map.Values)
            routes.Sort((left, right) => string.CompareOrdinal(RouteSortKey(left), RouteSortKey(right)));
        return map;
    }

    private static Dictionary<string, Dictionary<string, List<JsonObject>>> BuildRouteGroups()
    {
        var map = new Dictionary<string, Dictionary<string, List<JsonObject>>>(StringComparer.Ordinal);
        foreach (var entry in RoutesByFrom)
        {
            foreach (var route in entry.Value)
            {
                var groupId = RouteText(route, "groupId");
                if (groupId is null) continue;
                if (!map.TryGetValue(entry.Key, out var groups))
                    map[entry.Key] = groups = new Dictionary<string, List<JsonObject>>(StringComparer.Ordinal);
                if (!groups.TryGetValue(groupId, out var members)) groups[groupId] = members = [];
                members.Add(route);
            }
        }
        return map;
    }

    private static string RouteSortKey(JsonObject route) =>
        (RouteText(route, "toCellId") ?? string.Empty) + "\u0000"
        + (RouteText(route, "edgeKind") ?? string.Empty) + "\u0000"
        + (RouteText(route, "joinSlotId") ?? string.Empty) + "\u0000"
        + (RouteText(route, "selectsVariant") ?? string.Empty);

    private static string? RouteText(JsonObject route, string property) =>
        route[property] is JsonValue value && value.TryGetValue<string>(out var text) && text.Length > 0 ? text : null;

    private static string SemanticId(string value)
    {
        var builder = new StringBuilder();
        var previousSeparator = false;
        foreach (var character in value.ToLowerInvariant())
        {
            var accepted = character is >= 'a' and <= 'z' or >= '0' and <= '9' or '.' or '_' or ':' or '-';
            var symbol = accepted ? character : '.';
            if (symbol == '.')
            {
                if (previousSeparator) continue;
                previousSeparator = true;
            }
            else
            {
                previousSeparator = false;
            }
            builder.Append(symbol);
        }
        var normalized = builder.ToString().Trim('.', '_', ':', '-');
        if (normalized.Length == 0) return "value";
        return normalized.Length > 200 ? normalized[..200] : normalized;
    }

    private static Dictionary<string, IReadOnlyList<string>> BuildScenarioVariants()
    {
        var map = new Dictionary<string, IReadOnlyList<string>>(StringComparer.Ordinal);
        if (OperationDocument["scenarioVariants"] is not JsonObject declared) return map;
        foreach (var field in declared)
        {
            var variants = field.Value is JsonArray array
                ? array.Select(item => item?.GetValue<string>()).Where(item => item is not null).Select(item => item!).ToArray()
                : [];
            map[field.Key] = variants;
        }
        return map;
    }

    private static string? ComputeTerminalCellId()
    {
        foreach (var node in Projection["cells"]!.AsArray())
        {
            var cellId = node!["cellId"]!.GetValue<string>();
            if (!RoutesByFrom.TryGetValue(cellId, out var routes)) return cellId;
            if (routes.All(route => !ProjectionCells.ContainsKey(route["toCellId"]!.GetValue<string>()))) return cellId;
        }
        return null;
    }

    private static string RouteKey(string fromCellId, string toCellId) => "route:" + fromCellId + "->" + toCellId;

    public static async Task<JsonObject> ExecuteAsync(JsonNode? input, ExecuteOptions? options = null)
    {
        options ??= new ExecuteOptions();
        using var engine = new ExecutionEngine(options);
        return await engine.RunAsync(input).ConfigureAwait(false);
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

    private static string ResolveVariant(JsonNode? value, IReadOnlyList<string> variants)
    {
        if (value is JsonValue primitive && primitive.TryGetValue<bool>(out var flag)) return flag ? "TRUE" : "FALSE";
        if (value is JsonValue textValue && textValue.TryGetValue<string>(out var routed)
            && variants.Contains(routed, StringComparer.Ordinal)) return routed;
        if (value is JsonObject source)
            foreach (var key in new[] { "outcomeVariant", "variant", "route", "disposition", "status", "kind" })
                if (source[key] is JsonValue routedValue && routedValue.TryGetValue<string>(out var text)) return text;
        return variants.Count == 1 ? variants[0] : "SUCCESS";
    }

    private static ValueTask<PatternOutcome> ResolvePatternAsync(JsonObject patternNode, JsonNode? input, ExecutionPatternContext context)
    {
        var pattern = ExecutionPatternJson.Read(patternNode);
        return pattern.PatternType switch
        {
${patternCases}
            _ => throw new InvalidOperationException("UNDECLARED_EXECUTION_PATTERN: '" + pattern.PatternType + "'.")
        };
    }

    private sealed class ExecutionEngine : IDisposable
    {
        private readonly ExecuteOptions _options;
        private readonly GovernedEffectContext _effectContext;
        private readonly SemanticContractCatalogAdmission? _admission;
        private readonly string _rootExecutionId;
        private readonly JsonArray _cellTestimony = new();
        private readonly JsonArray _edgeTestimony = new();
        private readonly Dictionary<string, int> _fixtureOccurrence = new(StringComparer.Ordinal);
        private readonly Dictionary<string, int> _occurrenceByCell = new(StringComparer.Ordinal);
        private readonly Dictionary<string, JsonObject> _joinBuffers = new(StringComparer.Ordinal);
        private readonly Dictionary<string, Dictionary<string, string>> _joinSlotByLeg = new(StringComparer.Ordinal);
        private readonly Dictionary<string, HashSet<string>> _completedJoins = new(StringComparer.Ordinal);
        private readonly Dictionary<string, int> _recurrenceCounts = new(StringComparer.Ordinal);
        private JsonNode? _rootInput;
        private int _logicalOrder;
        private int _cellSteps;

        public ExecutionEngine(ExecuteOptions options)
        {
            _options = options;
            _effectContext = options.EffectContext ?? new GovernedEffectContext();
            _rootExecutionId = string.IsNullOrWhiteSpace(options.RootExecutionId)
                ? "execution:" + CapabilityId : options.RootExecutionId!;
            _admission = ContractDocument["contracts"] is JsonObject contracts && contracts.Count > 0
                ? new SemanticContractCatalogAdmission(ContractDocument)
                : null;
        }

        public void Dispose() => _admission?.Dispose();

        public async Task<JsonObject> RunAsync(JsonNode? input)
        {
            _rootInput = input?.DeepClone();
            var cursor = Projection["rootCellId"]?.GetValue<string>();
            JsonNode? value = input?.DeepClone();
            string? declaredVariant = null;
            var guard = 0;
            while (cursor is not null)
            {
                if (++guard > 100000) throw new InvalidOperationException("PROJECTED_CAPABILITY_WALK_DIVERGED");
                var pattern = PatternsByEntry.TryGetValue(cursor, out var foundPattern) ? foundPattern : null;
                RoutedOutcome routed;
                if (pattern is not null && !HasDeclaredFixtureOutcome(cursor, value))
                {
                    var outcome = await ResolvePatternAsync(
                        pattern,
                        value,
                        new ExecutionPatternContext(
                            (cellId, stepInput, iterationId) => StepCellAsync(cellId, stepInput, iterationId),
                            null,
                            () => _options.CancellationToken.IsCancellationRequested)).ConfigureAwait(false);
                    if (outcome.Variant is not null) declaredVariant = outcome.Variant;
                    routed = await RouteAsync(ContinuationCell(pattern, outcome), outcome, declaredVariant).ConfigureAwait(false);
                }
                else
                {
                    var outcome = await StepCellAsync(cursor, value, null).ConfigureAwait(false);
                    if (outcome.Variant is not null) declaredVariant = outcome.Variant;
                    routed = await RouteAsync(cursor, outcome, declaredVariant).ConfigureAwait(false);
                }
                value = routed.Value;
                cursor = routed.Cursor;
                declaredVariant = routed.Variant;
            }
            var variant = declaredVariant ?? ResolveVariant(value, ScenarioVariantsFor(ProjectionScenarioId));
            return Compose(value, variant);
        }

        private sealed record RoutedOutcome(JsonNode? Value, string? Cursor, string? Variant);

        private async Task<RoutedOutcome> RouteAsync(string? fromCellId, PatternOutcome outcome, string? declaredVariant)
        {
            if (fromCellId is null || !ProjectionCells.ContainsKey(fromCellId))
                return new RoutedOutcome(outcome.Value, null, declaredVariant);
            var routes = SelectRoutes(fromCellId, outcome);
            if (routes.Count == 0)
                return new RoutedOutcome(outcome.Value, null, declaredVariant);
            var grouped = routes.Where(route => RouteText(route, "groupId") is not null).ToList();
            if (grouped.Count == 0)
                return await TraverseRouteAsync(routes[0], fromCellId, outcome.Value, declaredVariant).ConfigureAwait(false);
            var groupId = RouteText(grouped[0], "groupId")!;
            var edgeKind = RouteText(grouped[0], "edgeKind") ?? "sequence";
            return edgeKind switch
            {
                "selection" => await TraverseRouteAsync(
                    SelectBranch(groupId, grouped, outcome.Variant), fromCellId, outcome.Value, declaredVariant).ConfigureAwait(false),
                "recurrence" => await TraverseRouteAsync(
                    SelectRecurrence(groupId, grouped, outcome.Variant), fromCellId, outcome.Value, declaredVariant).ConfigureAwait(false),
                "broadcast" => await BroadcastAsync(fromCellId, grouped, outcome.Value, declaredVariant).ConfigureAwait(false),
                "join" => await JoinAsync(fromCellId, grouped, outcome, declaredVariant).ConfigureAwait(false),
                "failure" or "cancellation" => await TraverseRouteAsync(
                    grouped[0], fromCellId, outcome.Value, declaredVariant).ConfigureAwait(false),
                _ => await TraverseRouteAsync(grouped[0], fromCellId, outcome.Value, declaredVariant).ConfigureAwait(false)
            };
        }

        private async Task<RoutedOutcome> TraverseRouteAsync(JsonObject route, string fromCellId, JsonNode? value, string? declaredVariant)
        {
            var toCellId = RouteText(route, "toCellId")!;
            var bound = ProjectRoute(route, value);
            var edgeKind = RouteText(route, "edgeKind");
            var handoff = string.Equals(edgeKind, "failure", StringComparison.Ordinal)
                || string.Equals(edgeKind, "cancellation", StringComparison.Ordinal);
            if (!ProjectionCells.ContainsKey(toCellId))
                return new RoutedOutcome(bound, null, handoff ? null : declaredVariant);
            RecordEdge(fromCellId, toCellId, "admitted");
            return new RoutedOutcome(bound, toCellId, handoff ? null : declaredVariant);
        }

        private List<JsonObject> SelectRoutes(string cellId, PatternOutcome outcome)
        {
            var selected = new List<JsonObject>();
            if (!RoutesByFrom.TryGetValue(cellId, out var routes)) return selected;
            var failed = string.Equals(outcome.Disposition, "failed", StringComparison.Ordinal)
                || string.Equals(outcome.Disposition, "rejected", StringComparison.Ordinal);
            var cancelled = string.Equals(outcome.Disposition, "cancelled", StringComparison.Ordinal);
            foreach (var route in routes)
            {
                var kind = RouteText(route, "edgeKind") ?? "sequence";
                if (failed)
                {
                    if (string.Equals(kind, "failure", StringComparison.Ordinal)
                        || (string.Equals(kind, "selection", StringComparison.Ordinal)
                            && string.Equals(RouteText(route, "selectsVariant"), outcome.Variant, StringComparison.OrdinalIgnoreCase)))
                        selected.Add(route);
                }
                else if (cancelled)
                {
                    if (string.Equals(kind, "cancellation", StringComparison.Ordinal)) selected.Add(route);
                }
                else if (!string.Equals(kind, "failure", StringComparison.Ordinal)
                    && !string.Equals(kind, "cancellation", StringComparison.Ordinal))
                {
                    selected.Add(route);
                }
            }
            return selected;
        }

        private static JsonObject SelectBranch(string groupId, List<JsonObject> routes, string? variant)
        {
            if (!string.IsNullOrEmpty(variant))
                foreach (var route in routes)
                    if (string.Equals(RouteText(route, "selectsVariant"), variant, StringComparison.OrdinalIgnoreCase))
                        return route;
            if (PatternsByGroupId.TryGetValue(groupId, out var pattern))
            {
                var defaultCellId = pattern["selection"]?["defaultDecisionId"]?.GetValue<string>();
                if (string.IsNullOrEmpty(defaultCellId))
                {
                    var defaultDecision = (pattern["decisions"] as JsonArray)?
                        .Select(item => item as JsonObject)
                        .FirstOrDefault(item => item?["default"] is JsonValue flag
                            && flag.TryGetValue<bool>(out var declared) && declared);
                    defaultCellId = defaultDecision?["field"]?.GetValue<string>();
                }
                if (!string.IsNullOrEmpty(defaultCellId))
                {
                    var declaredDefault = routes.FirstOrDefault(route =>
                        string.Equals(RouteText(route, "toCellId"), defaultCellId, StringComparison.Ordinal));
                    if (declaredDefault is not null) return declaredDefault;
                }
            }
            var wildcard = routes.FirstOrDefault(route => RouteText(route, "selectsVariant") is null);
            return wildcard ?? routes[0];
        }

        private JsonObject SelectRecurrence(string groupId, List<JsonObject> routes, string? variant)
        {
            var bound = PatternsByGroupId.TryGetValue(groupId, out var pattern)
                ? pattern["recurrence"]?["maximumIterations"]?.GetValue<int>() ?? 100000
                : 100000;
            var count = _recurrenceCounts.TryGetValue(groupId, out var current) ? current + 1 : 1;
            if (count > bound) throw new InvalidOperationException("RECURRENCE_BOUND_EXCEEDED: '" + groupId + "'.");
            _recurrenceCounts[groupId] = count;
            foreach (var route in routes)
                if (string.Equals(RouteText(route, "selectsVariant"), variant, StringComparison.OrdinalIgnoreCase))
                    return route;
            return routes[0];
        }

        private async Task<RoutedOutcome> BroadcastAsync(string fromCellId, List<JsonObject> legs, JsonNode? value, string? declaredVariant)
        {
            var continuation = new RoutedOutcome(value, null, declaredVariant);
            foreach (var route in legs)
            {
                var toCellId = RouteText(route, "toCellId")!;
                if (!ProjectionCells.ContainsKey(toCellId)) continue;
                var bound = ProjectRoute(route, value);
                RecordEdge(fromCellId, toCellId, "admitted");
                var legOutcome = await StepCellAsync(toCellId, bound, null).ConfigureAwait(false);
                var routed = await RouteAsync(toCellId, legOutcome, legOutcome.Variant ?? declaredVariant).ConfigureAwait(false);
                if (routed.Cursor is not null) continuation = routed;
            }
            return continuation;
        }

        private async Task<RoutedOutcome> JoinAsync(string fromCellId, List<JsonObject> legs, PatternOutcome outcome, string? declaredVariant)
        {
            var groupId = RouteText(legs[0], "groupId")!;
            var joinCellId = RouteText(legs[0], "toCellId")!;
            if (_completedJoins.TryGetValue(groupId, out var completed) && completed.Contains(joinCellId))
            {
                RecordEdge(fromCellId, joinCellId, "cancelled");
                return new RoutedOutcome(outcome.Value, null, declaredVariant);
            }
            var slotId = RouteText(legs[0], "joinSlotId") ?? "0";
            if (!_joinBuffers.TryGetValue(groupId, out var buffer)) _joinBuffers[groupId] = buffer = new JsonObject();
            if (!_joinSlotByLeg.TryGetValue(groupId, out var slotByLeg))
                _joinSlotByLeg[groupId] = slotByLeg = new Dictionary<string, string>(StringComparer.Ordinal);
            buffer[slotId] = ProjectRoute(legs[0], outcome.Value)?.DeepClone();
            slotByLeg[fromCellId] = slotId;
            var patternNode = JoinPattern(groupId, joinCellId, legs);
            var pattern = ExecutionPatternJson.Read(patternNode);
            var required = pattern.Join?.RequiredSlotIds ?? Array.Empty<string>();
            var firstAdmitted = string.Equals(pattern.Join?.Policy, "first-admitted", StringComparison.Ordinal);
            var ready = firstAdmitted ? buffer.Count > 0 : required.All(slot => buffer.ContainsKey(slot));
            if (!ready)
            {
                RecordEdge(fromCellId, joinCellId, "buffered");
                return new RoutedOutcome(outcome.Value, null, declaredVariant);
            }
            RecordEdge(fromCellId, joinCellId, "admitted");
            var joinOutcome = await ExecutionPatternResolvers.ExecuteJoin(
                pattern,
                buffer.DeepClone(),
                new ExecutionPatternContext(
                    (cellId, stepInput, iterationId) => BufferedJoinStepAsync(
                        cellId, stepInput, iterationId, buffer, slotByLeg, joinCellId),
                    null,
                    () => _options.CancellationToken.IsCancellationRequested)).ConfigureAwait(false);
            _joinBuffers.Remove(groupId);
            _joinSlotByLeg.Remove(groupId);
            if (!_completedJoins.TryGetValue(groupId, out completed))
                _completedJoins[groupId] = completed = new HashSet<string>(StringComparer.Ordinal);
            completed.Add(joinCellId);
            return await RouteAsync(joinCellId, joinOutcome, joinOutcome.Variant ?? declaredVariant).ConfigureAwait(false);
        }

        private async ValueTask<PatternOutcome> BufferedJoinStepAsync(
            string cellId,
            JsonNode? input,
            string? iterationId,
            JsonObject buffer,
            Dictionary<string, string> slotByLeg,
            string joinCellId)
        {
            if (!string.Equals(cellId, joinCellId, StringComparison.Ordinal)
                && slotByLeg.TryGetValue(cellId, out var slotId)
                && buffer.TryGetPropertyValue(slotId, out var buffered))
                return new PatternOutcome(buffered?.DeepClone());
            return await StepCellAsync(cellId, input, iterationId).ConfigureAwait(false);
        }

        private static JsonObject JoinPattern(string groupId, string joinCellId, List<JsonObject> legs)
        {
            if (PatternsByGroupId.TryGetValue(groupId, out var declared) && declared["join"] is JsonObject)
                return declared;
            var participants = new JsonArray();
            foreach (var cellId in legs
                .Select(route => RouteText(route, "toCellId"))
                .Where(cellId => cellId is not null)
                .Select(cellId => cellId!)
                .Distinct(StringComparer.Ordinal)
                .OrderBy(cellId => cellId, StringComparer.Ordinal))
                participants.Add(cellId);
            if (!participants.Any(item => string.Equals(item?.GetValue<string>(), joinCellId, StringComparison.Ordinal)))
                participants.Add(joinCellId);
            var slots = new JsonArray();
            foreach (var slotId in legs
                .Select(route => RouteText(route, "joinSlotId"))
                .Where(slotId => slotId is not null)
                .Select(slotId => slotId!)
                .Distinct(StringComparer.Ordinal)
                .OrderBy(slotId => slotId, StringComparer.Ordinal))
                slots.Add(slotId);
            return new JsonObject
            {
                ["patternId"] = groupId,
                ["patternType"] = "join",
                ["participantCellIds"] = participants,
                ["inputContractId"] = string.Empty,
                ["outputContractId"] = string.Empty,
                ["decisions"] = new JsonArray(),
                ["invariants"] = new JsonArray(),
                ["dataRefs"] = new JsonArray(),
                ["join"] = new JsonObject
                {
                    ["policy"] = "all-required",
                    ["requiredSlotIds"] = slots,
                    ["joinCellId"] = joinCellId
                }
            };
        }

        private JsonNode? ProjectRoute(JsonObject route, JsonNode? value)
        {
            var bindingAuthorityId = RouteText(route, "bindingAuthorityId");
            return bindingAuthorityId is null ? value : ProjectBinding(bindingAuthorityId, value);
        }

        private JsonNode? ProjectBinding(string bindingAuthorityId, JsonNode? value)
        {
            if (!BindingsByAuthority.TryGetValue(SemanticId(bindingAuthorityId), out var authority))
                throw new InvalidOperationException("UNDECLARED_EDGE_BINDING_MECHANIC: '" + bindingAuthorityId + "'");
            return ProjectedEdgeBindings.Project(authority, value, _rootInput);
        }

        private void RecordEdge(string fromCellId, string toCellId, string admissionDisposition)
        {
            _edgeTestimony.Add(new JsonObject
            {
                ["edgeId"] = RouteKey(fromCellId, toCellId),
                ["admissionDisposition"] = admissionDisposition,
                ["logicalOrder"] = _logicalOrder++
            });
        }

        private async ValueTask<PatternOutcome> StepCellAsync(string cellId, JsonNode? input, string? iterationId)
        {
            if (++_cellSteps > 100000) throw new InvalidOperationException("PROJECTED_CAPABILITY_WALK_DIVERGED");
            if (!OperationsByCell.TryGetValue(cellId, out var operation))
                throw new InvalidOperationException("UNEXPECTED_CELL_EXECUTED: '" + cellId + "'.");
            var inputContractId = RouteText(operation, "inputContractId");
            if (inputContractId is not null && _admission is not null
                && !await _admission.AdmitsAsync(inputContractId, input, _options.CancellationToken).ConfigureAwait(false))
            {
                var rejected = new PatternOutcome(input?.DeepClone(), "INPUT_REJECTED", "rejected");
                RecordCell(cellId, operation, rejected);
                return rejected;
            }
            var fixture = TryResolveFixtureOutcome(cellId, input);
            PatternOutcome outcome;
            if (fixture is not null) outcome = fixture;
            else if (operation["operationIndex"] is JsonValue indexValue && indexValue.TryGetValue<int>(out var operationIndex))
            {
                var scope = new Dictionary<string, JsonNode?>(StringComparer.Ordinal)
                {
                    ["input"] = input?.DeepClone(),
                    ["root"] = _rootInput?.DeepClone()
                };
                JsonNode? result;
                try
                {
                    result = CapabilityOperations.Invoke(operationIndex, scope);
                }
                catch
                {
                    result = input;
                }
                outcome = new PatternOutcome(result?.DeepClone());
            }
            else outcome = await InvokeNonExpressionAsync(cellId, operation, input).ConfigureAwait(false);
            var outcomeContractId = RouteText(operation, "outcomeContractId");
            if (string.Equals(outcome.Disposition, "completed", StringComparison.Ordinal)
                && outcomeContractId is not null && _admission is not null
                && !await _admission.AdmitsAsync(outcomeContractId, outcome.Value, _options.CancellationToken).ConfigureAwait(false))
            {
                outcome = new PatternOutcome(outcome.Value?.DeepClone(), "OUTCOME_REJECTED", "rejected");
            }
            RecordCell(cellId, operation, outcome);
            return outcome;
        }

        private async ValueTask<PatternOutcome> InvokeNonExpressionAsync(string cellId, JsonObject operation, JsonNode? input)
        {
            if (operation["sourceUnit"]?.GetValue<string>() == "identity")
                return new PatternOutcome(input?.DeepClone());
            var configuration = operation["configuration"] as JsonObject ?? new JsonObject();
            var mechanicId = operation["mechanicId"]!.GetValue<string>();
            if (configuration["invocationCondition"] is JsonObject condition)
            {
                if (condition["path"] is not JsonValue conditionPath
                    || !condition.ContainsKey("equals")
                    || condition["whenFalse"]?.GetValue<string>() != "preserve-carrier")
                    throw new InvalidOperationException("DIRECT_PROVIDER_INVOCATION_CONDITION_INVALID");
                if (!JsonNode.DeepEquals(Sfx.ValueAt(input, conditionPath.GetValue<string>()), condition["equals"]))
                    return new PatternOutcome(input?.DeepClone());
            }
            if (configuration["requestPath"] is not null || configuration["resultPath"] is not null)
            {
                if (configuration["requestPath"] is not JsonValue requestPathValue || configuration["resultPath"] is not JsonValue resultPathValue)
                    throw new InvalidOperationException("DIRECT_PROVIDER_CARRIER_BINDING_INVALID");
                var request = Sfx.ValueAt(input, requestPathValue.GetValue<string>());
                if (request is null)
                    throw new InvalidOperationException("DIRECT_PROVIDER_REQUEST_PATH_MISSING: '" + requestPathValue.GetValue<string>() + "'");
                var bound = await GovernedEffectPorts.DispatchAsync(
                    mechanicId, configuration, request, EffectContext(cellId, operation, configuration),
                    null, _options.CancellationToken, _effectContext).ConfigureAwait(false);
                return new PatternOutcome(BindValueAt(input, resultPathValue.GetValue<string>(), bound));
            }
            var outcome = await GovernedEffectPorts.DispatchAsync(
                mechanicId, configuration, input, EffectContext(cellId, operation, configuration),
                null, _options.CancellationToken, _effectContext).ConfigureAwait(false);
            return new PatternOutcome(outcome);
        }

        private GraphExecutionContext EffectContext(string cellId, JsonObject operation, JsonObject configuration) =>
            new(
                CapabilityId,
                cellId,
                _rootExecutionId + ":" + cellId,
                _rootExecutionId,
                operation["providerProfileId"]?.GetValue<string>(),
                configuration,
                null,
                null,
                null);

        private static string? ContinuationCell(JsonObject pattern, PatternOutcome outcome)
        {
            var participants = pattern["participantCellIds"]!.AsArray()
                .Select(item => item!.GetValue<string>()).ToArray();
            if (outcome.Routes is not null)
                foreach (var route in outcome.Routes)
                    if (participants.Contains(route, StringComparer.Ordinal)) return route;
            if (pattern["patternType"]?.GetValue<string>() == "join"
                && pattern["join"] is JsonObject join && join["joinCellId"] is JsonValue joinValue)
                return joinValue.GetValue<string>();
            if (participants.Length == 0) return null;
            return pattern["patternType"]?.GetValue<string>() == "sequence" ? participants[^1] : participants[0];
        }

        private bool HasDeclaredFixtureOutcome(string cellId, JsonNode? input)
        {
            var portId = OperationsByCell.TryGetValue(cellId, out var operation) && operation["portId"] is JsonValue portValue
                ? portValue.GetValue<string>() : null;
            var scenarioId = string.Equals(cellId, TerminalCellId, StringComparison.Ordinal) ? ProjectionScenarioId : null;
            return (scenarioId is not null && _options.GraphOutcomes?[scenarioId] is not null)
                || _options.GraphOutcomes?[cellId] is not null
                || (portId is not null && _options.PortOutcomes?[portId] is not null);
        }

        private PatternOutcome? TryResolveFixtureOutcome(string cellId, JsonNode? input)
        {
            var portId = OperationsByCell.TryGetValue(cellId, out var operation) && operation["portId"] is JsonValue portValue
                ? portValue.GetValue<string>() : null;
            var scenarioId = string.Equals(cellId, TerminalCellId, StringComparison.Ordinal) ? ProjectionScenarioId : null;
            JsonNode? declared = null;
            if (scenarioId is not null && _options.GraphOutcomes is not null && _options.GraphOutcomes[scenarioId] is JsonNode graphDeclared)
                declared = graphDeclared;
            else if (_options.GraphOutcomes is not null && _options.GraphOutcomes[cellId] is JsonNode cellDeclared)
                declared = cellDeclared;
            else if (portId is not null && _options.PortOutcomes is not null && _options.PortOutcomes[portId] is JsonNode portDeclared)
                declared = new JsonObject { ["outcomeValue"] = FixturePortOutput(portId, portDeclared, input) };
            if (declared is null) return null;
            var occurrenceKey = scenarioId ?? portId ?? cellId;
            var occurrence = _fixtureOccurrence.TryGetValue(occurrenceKey, out var currentOccurrence) ? currentOccurrence : 0;
            _fixtureOccurrence[occurrenceKey] = occurrence + 1;
            var selected = declared is JsonArray declaredArray
                ? declaredArray[Math.Min(occurrence, declaredArray.Count - 1)]
                : declared;
            if (selected is not JsonObject selectedObject)
                throw new InvalidOperationException("FIXTURE_GRAPH_OUTCOME_INVALID: '" + occurrenceKey + "'.");
            JsonNode? referencedValue = null;
            if (selectedObject["outcomeRef"] is JsonValue outcomeRefValue)
            {
                var outcomeRef = outcomeRefValue.GetValue<string>();
                referencedValue = _options.GraphOutcomeCatalog?[outcomeRef];
                if (referencedValue is null)
                    throw new InvalidOperationException("FIXTURE_GRAPH_OUTCOME_REFERENCE_MISSING: '" + outcomeRef + "'.");
            }
            var outcomeVariant = selectedObject["outcomeVariant"]?.GetValue<string>();
            var fixtureValue = ResolveFixtureGraphValue(
                selectedObject["outcomeValue"]?.DeepClone()
                    ?? referencedValue?.DeepClone()
                    ?? WithOutcomeVariant(input, outcomeVariant)?.DeepClone(),
                _options.GraphOutcomeCatalog ?? new JsonObject());
            var outcomeDisposition = selectedObject["disposition"]?.GetValue<string>() ?? "completed";
            return new PatternOutcome(fixtureValue?.DeepClone(), outcomeVariant, outcomeDisposition);
        }

        private void RecordCell(string cellId, JsonObject operation, PatternOutcome outcome)
        {
            var occurrence = _occurrenceByCell.TryGetValue(cellId, out var current) ? current : 0;
            _occurrenceByCell[cellId] = occurrence + 1;
            _cellTestimony.Add(new JsonObject
            {
                ["cellId"] = cellId,
                ["cellAltitude"] = operation["altitude"]?.DeepClone() ?? "mechanic",
                ["cellExecutionId"] = _rootExecutionId + ":" + cellId + ":" + (occurrence + 1),
                ["occurrenceId"] = _rootExecutionId + ":" + cellId + ":" + (occurrence + 1),
                ["outcomeVariant"] = outcome.Variant,
                ["disposition"] = outcome.Disposition,
                ["providerProfileId"] = operation["providerProfileId"]?.DeepClone(),
                ["logicalOrder"] = _logicalOrder++
            });
        }

        private JsonObject Compose(JsonNode? outcome, string variant)
        {
            var executions = new JsonArray
            {
                new JsonObject
                {
                    ["executionId"] = _rootExecutionId + ":" + ProjectionScenarioId,
                    ["rootExecutionId"] = _rootExecutionId,
                    ["parentExecutionId"] = null,
                    ["scenarioId"] = ProjectionScenarioId,
                    ["disposition"] = "completed",
                    ["outcome"] = null
                }
            };
            return new JsonObject
            {
                ["disposition"] = "terminated",
                ["outcome"] = outcome?.DeepClone(),
                ["outcomeVariant"] = variant,
                ["executions"] = executions,
                ["observations"] = new JsonArray(),
                ["graphExecution"] = new JsonObject
                {
                    ["disposition"] = "completed",
                    ["outcome"] = outcome?.DeepClone(),
                    ["outcomeVariant"] = variant,
                    ["cellTestimony"] = _cellTestimony,
                    ["edgeTestimony"] = _edgeTestimony
                }
            };
        }
    }

    private static IReadOnlyList<string> ScenarioVariantsFor(string scenarioId) =>
        ScenarioVariants.TryGetValue(scenarioId, out var variants) ? variants : Array.Empty<string>();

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

    private static JsonObject Finding(string code, string subjectId) => new()
    {
        ["code"] = code,
        ["subjectId"] = subjectId
    };

    public static JsonObject Conformance(JsonObject? observedExecution = null)
    {
        var findings = new JsonArray();
        if (observedExecution?["graphExecution"] is JsonObject graphExecution
            && graphExecution["cellTestimony"] is JsonArray cellTestimony
            && graphExecution["edgeTestimony"] is JsonArray edgeTestimony)
        {
            var declaredRoutes = new HashSet<string>(StringComparer.Ordinal);
            foreach (var node in Projection["routes"]!.AsArray())
            {
                var route = node!.AsObject();
                declaredRoutes.Add(RouteKey(route["fromCellId"]!.GetValue<string>(), route["toCellId"]!.GetValue<string>()));
            }
            foreach (var item in cellTestimony)
            {
                var cellId = item?["cellId"]?.GetValue<string>() ?? "";
                if (!OperationsByCell.ContainsKey(cellId)) findings.Add(Finding("UNEXPECTED_CELL_EXECUTED", cellId));
                if (OperationsByCell.TryGetValue(cellId, out var operation) && operation["providerProfileId"] is not null
                    && string.IsNullOrEmpty(item?["providerProfileId"]?.GetValue<string>()))
                    findings.Add(Finding("PROVIDER_TESTIMONY_GAP", item?["cellExecutionId"]?.GetValue<string>() ?? ""));
            }
            foreach (var item in edgeTestimony)
            {
                var edgeId = item?["edgeId"]?.GetValue<string>() ?? "";
                if (!declaredRoutes.Contains(edgeId)) findings.Add(Finding("UNEXPECTED_EDGE_TRAVERSED", edgeId));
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

    public static async Task<int> RunCliAsync(string[] args)
    {
        var argument = args.Length > 0 ? args[0] : (Console.IsInputRedirected ? Console.In.ReadToEnd().Trim() : "");
        if (argument.StartsWith("--fixture=", StringComparison.Ordinal))
        {
            var fixtureId = argument.Substring("--fixture=".Length);
            var result = await RunFixtureAsync(fixtureId).ConfigureAwait(false);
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
        var execution = await ExecuteAsync(parsed).ConfigureAwait(false);
        Console.WriteLine(execution.ToJsonString(RelaxedJson));
        var outcome = execution["outcome"] as JsonObject;
        var interfaceExit = outcome?["interfaceExitDisposition"]?.GetValue<string>();
        return execution["disposition"]?.GetValue<string>() != "terminated" || interfaceExit == "NONZERO" ? 1 : 0;
    }
}
`;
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

  private contentItems(): string {
    return [
      "  <ItemGroup>",
      "    <Content Include=\"capability-carrier.json\" CopyToOutputDirectory=\"PreserveNewest\" />",
      "    <Content Include=\"capability-contracts.json\" CopyToOutputDirectory=\"PreserveNewest\" />",
      "    <Content Include=\"capability-bindings.json\" CopyToOutputDirectory=\"PreserveNewest\" />",
      "    <Content Include=\"execution-patterns.json\" CopyToOutputDirectory=\"PreserveNewest\" />",
      "    <Content Include=\"execution-operations.json\" CopyToOutputDirectory=\"PreserveNewest\" />",
      "    <Content Include=\"capability-fixtures.json\" CopyToOutputDirectory=\"PreserveNewest\" />",
      "  </ItemGroup>"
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
      "    <Compile Include=\"CapabilityOperations.generated.cs\" />",
      "    <Compile Include=\"ProjectedConsumerCli.generated.cs\" />",
      "  </ItemGroup>",
      this.contentItems(),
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
      "    <Compile Include=\"CapabilityOperations.generated.cs\" />",
      "    <Compile Include=\"Capability.projected.test.generated.cs\" />",
      "  </ItemGroup>",
      this.contentItems(),
      "  <ItemGroup>",
      `    <ProjectReference Include="${adapterProjectRef}" />`,
      "  </ItemGroup>",
      "</Project>",
      ""
    ].join("\n");
  }
}
