import fs from "node:fs";
import path from "node:path";
import type { ConsumerExecutionEmbodimentPlanV3 } from "@sda/semantic-execution-graph-resolver";
import { sha256 } from "../../../primitives/sha256.js";
import type { ConsumerProjectionPlanFile } from "../../model/consumer-projection-plan.js";
import type { ConsumerInterfaceAuthority, JsonRecord } from "../../model/consumer-workspace-facts.js";
import type { CompiledOperation, ExecutionPattern } from "../../../projection/model/execution-pattern.js";
import { bindCapabilityExecution, resolveCodegenPatternRegistration } from "../pattern-binder.js";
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
  readonly codegenPatterns?: readonly string[];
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

function enrichCarrier(carrier: unknown, edges: readonly JsonRecord[]): unknown {
  const carrierRecord = classify(carrier);
  if (carrierRecord === null) return carrier;
  const edgeByRoute = new Map<string, JsonRecord>();
  for (const edge of edges) {
    const from = classify(edge.from);
    const to = classify(edge.to);
    if (!from || !to || typeof from.cellId !== "string" || typeof to.cellId !== "string") continue;
    const key = `${normalizeScenarioId(from.cellId)}\u0000${normalizeScenarioId(to.cellId)}`;
    if (!edgeByRoute.has(key)) edgeByRoute.set(key, edge);
  }
  const enrichRoute = (value: unknown, defaultFrom?: string): unknown => {
    const route = classify(value);
    if (route === null) return value;
    const from = typeof route.fromCellId === "string" ? route.fromCellId : defaultFrom;
    const to = typeof route.toCellId === "string"
      ? route.toCellId
      : typeof route.targetScenarioId === "string" ? `cell:scenario:${route.targetScenarioId}` : undefined;
    const edge = from !== undefined && to !== undefined
      ? edgeByRoute.get(`${normalizeScenarioId(from)}\u0000${normalizeScenarioId(to)}`)
      : undefined;
    return Object.freeze({
      ...route,
      ...(route.fromCellId === undefined && from !== undefined ? { fromCellId: from } : {}),
      ...(route.toCellId === undefined && to !== undefined ? { toCellId: to } : {}),
      ...(edge !== undefined && route.edgeKind === undefined && typeof edge.kind === "string" ? { edgeKind: edge.kind } : {}),
      ...(edge !== undefined && route.groupId === undefined && typeof edge.groupId === "string" ? { groupId: edge.groupId } : {}),
      ...(edge !== undefined && route.joinSlotId === undefined && typeof edge.joinSlotId === "string" ? { joinSlotId: edge.joinSlotId } : {}),
      ...(edge !== undefined && route.selectsVariant === undefined && typeof edge.selectsVariant === "string" ? { selectsVariant: edge.selectsVariant } : {}),
      ...(edge !== undefined && route.bindingAuthorityId === undefined && typeof edge.bindingAuthorityId === "string" ? { bindingAuthorityId: edge.bindingAuthorityId } : {})
    });
  };
  const enrichScope = (value: unknown, defaultFrom?: string): JsonRecord => {
    const scope = classify(value) ?? {};
    const routes = Array.isArray(scope.routes) ? scope.routes.map((route) => enrichRoute(route, defaultFrom)) : [];
    return Object.freeze({ ...scope, routes: Object.freeze(routes) });
  };
  const scopes = (value: unknown): readonly JsonRecord[] =>
    Array.isArray(value) ? value.map((item) => classify(item)).filter((item): item is JsonRecord => item !== null) : [];
  return Object.freeze({
    ...carrierRecord,
    scenarioCells: Object.freeze(scopes(carrierRecord.scenarioCells).map((scenario) =>
      enrichScope(scenario, typeof scenario.scenarioId === "string" ? `cell:scenario:${scenario.scenarioId}` : undefined))),
    eventExecutionProjections: Object.freeze(scopes(carrierRecord.eventExecutionProjections).map((projection) => enrichScope(projection))),
    mechanicCircuits: Object.freeze(scopes(carrierRecord.mechanicCircuits).map((circuit) => enrichScope(circuit))),
    providerCircuits: Object.freeze(scopes(carrierRecord.providerCircuits).map((circuit) => enrichScope(circuit)))
  });
}

function normalizeScenarioId(value: string): string {
  const normalized = value
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, ".")
    .replace(/^[._:-]+/, "")
    .replace(/[._:-]+$/, "");
  return (normalized.length > 0 ? normalized : "value").slice(0, 200);
}

function scenarioIdOf(cell: JsonRecord): string {
  const semanticAddress = typeof cell.semanticAddress === "string" ? cell.semanticAddress : "";
  const segments = semanticAddress.split("/scenario/");
  const raw = segments.length > 1 ? segments[segments.length - 1]! : String(cell.cellId ?? "");
  return normalizeScenarioId(raw);
}

function carrierScenarioIdOf(cell: JsonRecord): string {
  const cellId = typeof cell.cellId === "string" ? cell.cellId : "";
  return cellId.startsWith("cell:scenario:")
    ? normalizeScenarioId(cellId.slice("cell:scenario:".length))
    : scenarioIdOf(cell);
}

export class CsharpCapabilityExecutionEmitter {
  emit(input: CsharpCapabilityExecutionEmitterInput): readonly ConsumerProjectionPlanFile[] {
    const { plan, registry } = input;
    const bound = bindCapabilityExecution(plan as unknown as JsonRecord, {
      target: "csharp",
      registry,
      ...(input.codegenPatterns ? { codegenPatterns: input.codegenPatterns } : {})
    });
    const graph = plan.canonicalGraph;
    const codegenPatterns = bound.patternCatalog.patterns.filter((pattern) => pattern.mode === "codegen");
    for (const pattern of codegenPatterns) {
      resolveCodegenPatternRegistration(input.repositoryRoot, registry, "csharp", pattern.patternType);
    }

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
    const scenarios: JsonRecord[] = [];
    for (const cell of graph.cells) {
      if (cell.altitude !== "scenario") continue;
      const scenarioCell = cell as unknown as JsonRecord;
      scenarioVariants[scenarioIdOf(scenarioCell)] = rawVariants(scenarioCell);
      const cellInput = classify(scenarioCell.input);
      const cellOutcome = classify(scenarioCell.outcome);
      const decomposition = graph.decompositions.find((candidate) =>
        (candidate as unknown as JsonRecord).parentCellId === scenarioCell.cellId);
      const exitCellIds = decomposition && Array.isArray((decomposition as unknown as JsonRecord).exitCellIds)
        ? ((decomposition as unknown as JsonRecord).exitCellIds as unknown[]).filter((item): item is string => typeof item === "string")
        : [];
      scenarios.push(Object.freeze({
        scenarioId: carrierScenarioIdOf(scenarioCell),
        scenarioCellId: typeof scenarioCell.cellId === "string" ? scenarioCell.cellId : "",
        exitCellId: exitCellIds.length > 0 ? exitCellIds[exitCellIds.length - 1]! : (typeof scenarioCell.cellId === "string" ? scenarioCell.cellId : ""),
        inputContractId: cellInput && typeof cellInput.contractId === "string" ? cellInput.contractId : "",
        outcomeContractId: cellOutcome && typeof cellOutcome.contractId === "string" ? cellOutcome.contractId : "",
        outcomeVariants: rawVariants(scenarioCell)
      }));
    }
    scenarios.sort((left, right) => String(left.scenarioId).localeCompare(String(right.scenarioId)));
    const rootCellId = typeof graph.rootCellId === "string" ? graph.rootCellId : "";
    const rootScenarioId = rootCellId.startsWith("cell:scenario:")
      ? normalizeScenarioId(rootCellId.slice("cell:scenario:".length))
      : undefined;

    const operationDocument = {
      operationCatalogType: "execution-operation-catalog.v1",
      capabilityId: plan.capabilityId,
      canonicalGraphDigest: plan.canonicalGraphDigest,
      realizedGraphDigest: plan.realizedGraphDigest,
      scenarioVariants,
      scenarios,
      ...(rootScenarioId !== undefined ? { rootScenarioId } : {}),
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
      entry("csharp/capability-carrier.json", json(enrichCarrier(bound.carrier, graph.edges as unknown as readonly JsonRecord[])), executionPointers),
      entry("csharp/capability-contracts.json", json(plan.contractCatalog ?? {}), executionPointers),
      entry("csharp/capability-bindings.json", json(plan.bindingAuthorities ?? []), executionPointers),
      entry("csharp/execution-patterns.json", json(patternDocument), executionPointers),
      entry("csharp/execution-operations.json", json(operationDocument), executionPointers),
      entry("csharp/capability-fixtures.json", json(input.fixtures), executionPointers),
      entry("csharp/CapabilityOperations.generated.cs", this.renderOperations(plan, compiled), executionPointers),
      entry("csharp/Program.generated.cs", this.renderExecutionBody(plan, registrations, codegenPatterns), executionPointers),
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
      registrations: readonly JsonRecord[], codegenPatterns: readonly ExecutionPattern[] = []): string {
    const patternCases = registrations
      .filter((registration) => registration.mode === "execute")
      .map((registration) => `        ${literal(registration.patternType)} => ExecutionPatternResolvers.${String(registration.providerExport)}(pattern, input, context),`)
      .join("\n");
    const body = `// GENERATED CAPABILITY EXECUTION BODY. Do not hand-edit.
// canonicalGraphDigest: ${plan.canonicalGraphDigest}
// realizedGraphDigest: ${plan.realizedGraphDigest}
#nullable enable
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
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
    private static readonly Dictionary<string, JsonObject> OperationsByCell = BuildOperationsByCell();
    private static readonly HashSet<string> GroupPatternTypes = new(StringComparer.Ordinal)
    {
        "selection", "broadcast", "join", "recurrence", "failure", "cancellation"
    };
    private static readonly Dictionary<string, JsonObject> PatternsByEntry = BuildPatternsByEntry();
    private static readonly Dictionary<string, JsonObject> PatternsByGroupId = BuildPatternsByGroupId();
    private static readonly Dictionary<string, JsonObject> DescentsByParent = BuildDescentsByParent();
    private static readonly Dictionary<string, JsonObject> BindingsByAuthority = BuildBindingsByAuthority();
    private static readonly Dictionary<string, IReadOnlyList<string>> ScenarioVariants = BuildScenarioVariants();
    private static readonly JsonArray ConformanceClosures = OperationDocument["conformanceClosures"] as JsonArray ?? new JsonArray();
    private static readonly Dictionary<string, JsonObject> ScenarioCellsById = BuildScenarioCells();
    private static readonly Dictionary<string, List<JsonObject>> ScenarioRoutesById = BuildScenarioRoutes();
    private static readonly Dictionary<string, JsonObject> ScenarioDescriptors = BuildScenarioDescriptors();
    private static readonly Dictionary<string, ScenarioProgram> ScenarioPrograms = BuildScenarioPrograms();
    private static readonly string? RootScenarioId = ResolveRootScenarioId();

    private static JsonObject LoadDocument(string name) =>
        JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, name)))!.AsObject();

    private static JsonArray LoadArray(string name) =>
        JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, name))) as JsonArray ?? new JsonArray();

    private static Dictionary<string, JsonObject> BuildProjectionCells(JsonObject projection)
    {
        var map = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var node in projection["cells"]!.AsArray())
        {
            var cell = node!.AsObject();
            map[cell["cellId"]!.GetValue<string>()] = cell;
        }
        return map;
    }

    private sealed class ScenarioProgram
    {
        public string ScenarioId { get; init; } = string.Empty;
        public JsonObject Projection { get; init; } = new();
        public string RootCellId { get; init; } = string.Empty;
        public string? TerminalCellId { get; init; }
        public string? InputContractId { get; init; }
        public string? OutcomeContractId { get; init; }
        public IReadOnlyList<string> OutcomeVariants { get; init; } = Array.Empty<string>();
        public Dictionary<string, JsonObject> Cells { get; init; } = new(StringComparer.Ordinal);
        public Dictionary<string, List<JsonObject>> RoutesByFrom { get; init; } = new(StringComparer.Ordinal);
        public Dictionary<string, Dictionary<string, List<JsonObject>>> GroupsByFrom { get; init; } = new(StringComparer.Ordinal);
    }

    private static Dictionary<string, JsonObject> BuildScenarioCells()
    {
        var map = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        if (Carrier["scenarioCells"] is not JsonArray cells) return map;
        foreach (var node in cells)
        {
            if (node is not JsonObject cell) continue;
            var scenarioId = cell["scenarioId"]?.GetValue<string>();
            if (!string.IsNullOrEmpty(scenarioId)) map[scenarioId!] = cell;
        }
        return map;
    }

    private static Dictionary<string, List<JsonObject>> BuildScenarioRoutes()
    {
        var map = new Dictionary<string, List<JsonObject>>(StringComparer.Ordinal);
        foreach (var entry in ScenarioCellsById)
        {
            var routes = new List<JsonObject>();
            if (entry.Value["routes"] is JsonArray declared)
                foreach (var node in declared)
                    if (node is JsonObject route) routes.Add(route);
            routes.Sort((left, right) => string.CompareOrdinal(ScenarioRouteSortKey(left), ScenarioRouteSortKey(right)));
            map[entry.Key] = routes;
        }
        return map;
    }

    private static string ScenarioRouteSortKey(JsonObject route) =>
        (RouteText(route, "routeId") ?? string.Empty) + "\u0000"
        + (RouteText(route, "targetScenarioId") ?? string.Empty) + "\u0000"
        + (RouteText(route, "edgeKind") ?? string.Empty) + "\u0000"
        + (RouteText(route, "selectsVariant") ?? string.Empty);

    private static Dictionary<string, JsonObject> BuildScenarioDescriptors()
    {
        var map = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        if (OperationDocument["scenarios"] is not JsonArray declared) return map;
        foreach (var node in declared)
        {
            if (node is not JsonObject descriptor) continue;
            var scenarioId = descriptor["scenarioId"]?.GetValue<string>();
            if (!string.IsNullOrEmpty(scenarioId)) map[scenarioId!] = descriptor;
        }
        return map;
    }

    private static Dictionary<string, ScenarioProgram> BuildScenarioPrograms()
    {
        var map = new Dictionary<string, ScenarioProgram>(StringComparer.Ordinal);
        if (Carrier["eventExecutionProjections"] is not JsonArray projections) return map;
        foreach (var node in projections)
        {
            if (node is not JsonObject projection) continue;
            var scenarioId = projection["parentScenarioId"]?.GetValue<string>();
            if (string.IsNullOrEmpty(scenarioId)) continue;
            var cells = BuildProjectionCells(projection);
            var routesByFrom = BuildRoutes(projection);
            var descriptor = ScenarioDescriptors.TryGetValue(scenarioId!, out var declaredDescriptor) ? declaredDescriptor : null;
            var outcomeVariants = descriptor?["outcomeVariants"] is JsonArray variantArray
                ? variantArray.Select(item => item?.GetValue<string>()).Where(item => item is not null).Select(item => item!).ToArray()
                : Array.Empty<string>();
            map[scenarioId!] = new ScenarioProgram
            {
                ScenarioId = scenarioId!,
                Projection = projection,
                RootCellId = RouteText(projection, "rootCellId")
                    ?? throw new InvalidOperationException("PROJECTED_CAPABILITY_PROJECTION_MISSING: '" + scenarioId + "'."),
                TerminalCellId = ComputeTerminalCellId(projection, cells, routesByFrom),
                InputContractId = descriptor is null ? null : RouteText(descriptor, "inputContractId"),
                OutcomeContractId = descriptor is null ? null : RouteText(descriptor, "outcomeContractId"),
                OutcomeVariants = outcomeVariants,
                Cells = cells,
                RoutesByFrom = routesByFrom,
                GroupsByFrom = BuildRouteGroups(routesByFrom)
            };
        }
        return map;
    }

    private static string? ResolveRootScenarioId()
    {
        if (OperationDocument["rootScenarioId"] is JsonValue declared
            && declared.TryGetValue<string>(out var rootScenarioId) && rootScenarioId.Length > 0)
            return rootScenarioId;
        var incoming = new HashSet<string>(StringComparer.Ordinal);
        foreach (var routes in ScenarioRoutesById.Values)
            foreach (var route in routes)
            {
                var target = ScenarioRouteTarget(route);
                if (target is not null) incoming.Add(target);
            }
        string? fallback = null;
        foreach (var scenario in ScenarioCellsById.Values
            .OrderBy(item => item["sequence"] is JsonValue value && value.TryGetValue<int>(out var sequence) ? sequence : int.MaxValue)
            .ThenBy(item => item["scenarioId"]?.GetValue<string>() ?? string.Empty, StringComparer.Ordinal))
        {
            var scenarioId = scenario["scenarioId"]?.GetValue<string>();
            if (string.IsNullOrEmpty(scenarioId)) continue;
            fallback ??= scenarioId;
            if (!incoming.Contains(scenarioId!)) return scenarioId;
        }
        return fallback;
    }

    private static string? ScenarioRouteTarget(JsonObject route)
    {
        if (string.Equals(RouteText(route, "semanticProgress"), "terminating", StringComparison.Ordinal)) return null;
        var declared = RouteText(route, "targetScenarioId");
        if (declared is not null) return declared;
        var toCellId = RouteText(route, "toCellId");
        const string prefix = "cell:scenario:";
        return toCellId is not null && toCellId.StartsWith(prefix, StringComparison.Ordinal)
            ? SemanticId(toCellId.Substring(prefix.Length))
            : null;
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

    private static Dictionary<string, JsonObject> BuildDescentsByParent()
    {
        var map = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var node in PatternDocument["patterns"]!.AsArray())
        {
            var pattern = node!.AsObject();
            if (!string.Equals(pattern["patternType"]?.GetValue<string>(), "decomposition", StringComparison.Ordinal)) continue;
            if (pattern["decomposition"] is not JsonObject decomposition || decomposition["descent"]?.GetValue<bool>() != true) continue;
            var patternId = pattern["patternId"]?.GetValue<string>();
            if (string.IsNullOrEmpty(patternId) || !patternId!.StartsWith("decomposition:", StringComparison.Ordinal)) continue;
            map[patternId.Substring("decomposition:".Length)] = pattern;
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

    private static Dictionary<string, List<JsonObject>> BuildRoutes(JsonObject projection)
    {
        var map = new Dictionary<string, List<JsonObject>>(StringComparer.Ordinal);
        foreach (var node in projection["routes"]!.AsArray())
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

    private static Dictionary<string, Dictionary<string, List<JsonObject>>> BuildRouteGroups(
        Dictionary<string, List<JsonObject>> routesByFrom)
    {
        var map = new Dictionary<string, Dictionary<string, List<JsonObject>>>(StringComparer.Ordinal);
        foreach (var entry in routesByFrom)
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

    private static string? ComputeTerminalCellId(JsonObject projection,
        Dictionary<string, JsonObject> cells, Dictionary<string, List<JsonObject>> routesByFrom)
    {
        foreach (var node in projection["cells"]!.AsArray())
        {
            var cellId = node!["cellId"]!.GetValue<string>();
            if (!routesByFrom.TryGetValue(cellId, out var routes)) return cellId;
            if (routes.All(route => !cells.ContainsKey(route["toCellId"]!.GetValue<string>()))) return cellId;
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
        private readonly JsonArray _patternTestimony = new();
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
            if (RootScenarioId is null) throw new InvalidOperationException("CAPABILITY_CARRIER_HAS_NO_SCENARIOS");
            _rootInput = input?.DeepClone();
            var executions = new JsonArray();
            var occurrenceByScenario = new Dictionary<string, int>(StringComparer.Ordinal);
            var pending = new List<KeyValuePair<string, JsonNode?>> { new(RootScenarioId, input?.DeepClone()) };
            PatternOutcome? final = null;
            var guard = 0;
            while (pending.Count > 0)
            {
                if (++guard > 100000) throw new InvalidOperationException("PROJECTED_CAPABILITY_WALK_DIVERGED");
                var token = pending[0];
                pending.RemoveAt(0);
                if (!ScenarioPrograms.TryGetValue(token.Key, out var program))
                    throw new InvalidOperationException("CAPABILITY_CARRIER_PROJECTION_MISSING: '" + token.Key + "'.");
                var outcome = await ExecuteScenarioAsync(program, token.Value).ConfigureAwait(false);
                final = outcome;
                var occurrence = occurrenceByScenario.TryGetValue(token.Key, out var currentOccurrence) ? currentOccurrence : 0;
                occurrenceByScenario[token.Key] = occurrence + 1;
                executions.Add(new JsonObject
                {
                    ["executionId"] = _rootExecutionId + ":" + token.Key + (occurrence > 0 ? ":" + occurrence : string.Empty),
                    ["rootExecutionId"] = _rootExecutionId,
                    ["parentExecutionId"] = null,
                    ["scenarioId"] = token.Key,
                    ["disposition"] = outcome.Disposition,
                    ["outcome"] = null
                });
                foreach (var continuation in RouteScenario(token.Key, outcome)) pending.Add(continuation);
            }
            if (final is null) throw new InvalidOperationException("CAPABILITY_CARRIER_NO_TERMINAL_OUTCOME");
            return Compose(executions, final);
        }

        private async Task<PatternOutcome> ExecuteScenarioAsync(ScenarioProgram program, JsonNode? input)
        {
            if (program.InputContractId is not null && _admission is not null
                && !await _admission.AdmitsAsync(program.InputContractId, input, _options.CancellationToken).ConfigureAwait(false))
                return new PatternOutcome(input?.DeepClone(), "INPUT_REJECTED", "rejected");
            var walked = await WalkAsync(program, input).ConfigureAwait(false);
            if (program.OutcomeContractId is not null && _admission is not null
                && !await _admission.AdmitsAsync(program.OutcomeContractId, walked.Value, _options.CancellationToken).ConfigureAwait(false))
                return new PatternOutcome(walked.Value?.DeepClone(), "OUTCOME_REJECTED", "rejected");
            return walked;
        }

        private async Task<PatternOutcome> WalkAsync(ScenarioProgram program, JsonNode? input)
        {
            var cursor = program.RootCellId;
            JsonNode? value = input?.DeepClone();
            string? declaredVariant = null;
            var guard = 0;
            while (cursor is not null)
            {
                if (++guard > 100000) throw new InvalidOperationException("PROJECTED_CAPABILITY_WALK_DIVERGED");
                var pattern = PatternsByEntry.TryGetValue(cursor, out var foundPattern) ? foundPattern : null;
                RoutedOutcome routed;
                if (pattern is not null && !HasDeclaredFixtureOutcome(program, cursor, value))
                {
                    var patternTiming = SampleTiming();
                    var outcome = await ResolvePatternAsync(
                        pattern,
                        value,
                        new ExecutionPatternContext(
                            (cellId, stepInput, iterationId) => StepCellAsync(program, cellId, stepInput, iterationId),
                            null,
                            () => _options.CancellationToken.IsCancellationRequested)).ConfigureAwait(false);
                    RecordPattern(pattern, null, patternTiming);
                    if (outcome.Variant is not null) declaredVariant = outcome.Variant;
                    routed = await RouteAsync(program, ContinuationCell(pattern, outcome), outcome, declaredVariant).ConfigureAwait(false);
                }
                else
                {
                    var outcome = await StepCellAsync(program, cursor, value, null).ConfigureAwait(false);
                    if (outcome.Variant is not null) declaredVariant = outcome.Variant;
                    routed = await RouteAsync(program, cursor, outcome, declaredVariant).ConfigureAwait(false);
                }
                value = routed.Value;
                cursor = routed.Cursor;
                declaredVariant = routed.Variant;
            }
            var variant = declaredVariant ?? ResolveVariant(value, program.OutcomeVariants.Count > 0
                ? program.OutcomeVariants
                : ScenarioVariantsFor(program.ScenarioId));
            return new PatternOutcome(value, variant, "completed");
        }

        private List<KeyValuePair<string, JsonNode?>> RouteScenario(string scenarioId, PatternOutcome outcome)
        {
            var continuations = new List<KeyValuePair<string, JsonNode?>>();
            if (!ScenarioRoutesById.TryGetValue(scenarioId, out var routes) || routes.Count == 0) return continuations;
            var selected = SelectRoutes(routes, outcome);
            if (selected.Count == 0) return continuations;
            foreach (var route in selected.Where(route => RouteText(route, "groupId") is null))
                AddScenarioContinuation(continuations, scenarioId, route, outcome.Value);
            foreach (var group in selected
                .Where(route => RouteText(route, "groupId") is not null)
                .GroupBy(route => RouteText(route, "groupId")!)
                .OrderBy(group => group.Key, StringComparer.Ordinal))
            {
                var members = group.ToList();
                var kind = ScenarioGroupKind(group.Key, members);
                if (string.Equals(kind, "selection", StringComparison.Ordinal))
                    AddScenarioContinuation(continuations, scenarioId, SelectBranch(group.Key, members, outcome.Variant), outcome.Value);
                else if (string.Equals(kind, "recurrence", StringComparison.Ordinal))
                    AddScenarioContinuation(continuations, scenarioId, SelectRecurrence(group.Key, members, outcome.Variant), outcome.Value);
                else
                    foreach (var route in members) AddScenarioContinuation(continuations, scenarioId, route, outcome.Value);
            }
            return continuations;
        }

        private static string ScenarioGroupKind(string groupId, List<JsonObject> members)
        {
            var edgeKind = RouteText(members[0], "edgeKind");
            if (!string.IsNullOrEmpty(edgeKind)) return edgeKind!;
            return PatternsByGroupId.TryGetValue(groupId, out var pattern)
                ? pattern["patternType"]?.GetValue<string>() ?? "sequence"
                : "sequence";
        }

        private void AddScenarioContinuation(List<KeyValuePair<string, JsonNode?>> continuations,
            string scenarioId, JsonObject route, JsonNode? value)
        {
            var target = ScenarioRouteTarget(route);
            if (target is null) return;
            var fromCellId = RouteText(route, "fromCellId") ?? "cell:scenario:" + scenarioId;
            var toCellId = RouteText(route, "toCellId") ?? "cell:scenario:" + target;
            RecordEdge(fromCellId, toCellId, "admitted");
            continuations.Add(new KeyValuePair<string, JsonNode?>(target, ProjectRoute(route, value)));
        }

        private sealed record RoutedOutcome(JsonNode? Value, string? Cursor, string? Variant);

        private async Task<RoutedOutcome> RouteAsync(ScenarioProgram program, string? fromCellId, PatternOutcome outcome, string? declaredVariant)
        {
            if (fromCellId is null || !program.Cells.ContainsKey(fromCellId))
                return new RoutedOutcome(outcome.Value, null, declaredVariant);
            var routes = program.RoutesByFrom.TryGetValue(fromCellId, out var declaredRoutes) ? declaredRoutes : null;
            var selected = SelectRoutes(routes, outcome);
            if (selected.Count == 0)
                return new RoutedOutcome(outcome.Value, null, declaredVariant);
            var grouped = selected.Where(route => RouteText(route, "groupId") is not null).ToList();
            if (grouped.Count == 0)
                return await TraverseRouteAsync(program, selected[0], fromCellId, outcome.Value, declaredVariant).ConfigureAwait(false);
            var groupId = RouteText(grouped[0], "groupId")!;
            var edgeKind = RouteText(grouped[0], "edgeKind") ?? "sequence";
            return edgeKind switch
            {
                "selection" => await TraverseRouteAsync(program,
                    SelectBranch(groupId, grouped, outcome.Variant), fromCellId, outcome.Value, declaredVariant).ConfigureAwait(false),
                "recurrence" => await TraverseRouteAsync(program,
                    SelectRecurrence(groupId, grouped, outcome.Variant), fromCellId, outcome.Value, declaredVariant).ConfigureAwait(false),
                "broadcast" => await BroadcastAsync(program, fromCellId, grouped, outcome.Value, declaredVariant).ConfigureAwait(false),
                "join" => await JoinAsync(program, fromCellId, grouped, outcome, declaredVariant).ConfigureAwait(false),
                _ => await TraverseRouteAsync(program, grouped[0], fromCellId, outcome.Value, declaredVariant).ConfigureAwait(false)
            };
        }

        private async Task<RoutedOutcome> TraverseRouteAsync(ScenarioProgram program, JsonObject route,
            string fromCellId, JsonNode? value, string? declaredVariant)
        {
            var toCellId = RouteText(route, "toCellId")!;
            var bound = ProjectRoute(route, value);
            var edgeKind = RouteText(route, "edgeKind");
            var handoff = string.Equals(edgeKind, "failure", StringComparison.Ordinal)
                || string.Equals(edgeKind, "cancellation", StringComparison.Ordinal);
            if (!program.Cells.ContainsKey(toCellId))
                return new RoutedOutcome(bound, null, handoff ? null : declaredVariant);
            RecordEdge(fromCellId, toCellId, "admitted");
            return new RoutedOutcome(bound, toCellId, handoff ? null : declaredVariant);
        }

        private static List<JsonObject> SelectRoutes(List<JsonObject>? routes, PatternOutcome outcome)
        {
            var selected = new List<JsonObject>();
            if (routes is null) return selected;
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

        private async Task<RoutedOutcome> BroadcastAsync(ScenarioProgram program, string fromCellId, List<JsonObject> legs, JsonNode? value, string? declaredVariant)
        {
            var continuation = new RoutedOutcome(value, null, declaredVariant);
            foreach (var route in legs)
            {
                var toCellId = RouteText(route, "toCellId")!;
                if (!program.Cells.ContainsKey(toCellId)) continue;
                var bound = ProjectRoute(route, value);
                RecordEdge(fromCellId, toCellId, "admitted");
                var legOutcome = await StepCellAsync(program, toCellId, bound, null).ConfigureAwait(false);
                var routed = await RouteAsync(program, toCellId, legOutcome, legOutcome.Variant ?? declaredVariant).ConfigureAwait(false);
                if (routed.Cursor is not null) continuation = routed;
            }
            return continuation;
        }

        private async Task<RoutedOutcome> JoinAsync(ScenarioProgram program, string fromCellId, List<JsonObject> legs, PatternOutcome outcome, string? declaredVariant)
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
            var joinTiming = SampleTiming();
            var joinOutcome = await ExecutionPatternResolvers.ExecuteJoin(
                pattern,
                buffer.DeepClone(),
                new ExecutionPatternContext(
                    (cellId, stepInput, iterationId) => BufferedJoinStepAsync(
                        program, cellId, stepInput, iterationId, buffer, slotByLeg, joinCellId),
                    null,
                    () => _options.CancellationToken.IsCancellationRequested)).ConfigureAwait(false);
            RecordPattern(patternNode, joinCellId, joinTiming);
            _joinBuffers.Remove(groupId);
            _joinSlotByLeg.Remove(groupId);
            if (!_completedJoins.TryGetValue(groupId, out completed))
                _completedJoins[groupId] = completed = new HashSet<string>(StringComparer.Ordinal);
            completed.Add(joinCellId);
            return await RouteAsync(program, joinCellId, joinOutcome, joinOutcome.Variant ?? declaredVariant).ConfigureAwait(false);
        }

        private async ValueTask<PatternOutcome> BufferedJoinStepAsync(
            ScenarioProgram program,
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
            return await StepCellAsync(program, cellId, input, iterationId).ConfigureAwait(false);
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
            var timing = SampleTiming();
            var entry = new JsonObject
            {
                ["edgeId"] = RouteKey(fromCellId, toCellId),
                ["admissionDisposition"] = admissionDisposition,
                ["logicalOrder"] = _logicalOrder++
            };
            StampTiming(entry, timing);
            _edgeTestimony.Add(entry);
        }

        private void RecordPattern(JsonObject pattern, string? groupId, (DateTimeOffset StartedAt, long StartedMono) timing)
        {
            var entry = new JsonObject
            {
                ["testimonyType"] = "pattern-execution-testimony.v1",
                ["patternType"] = pattern["patternType"]?.DeepClone(),
                ["patternId"] = pattern["patternId"]?.DeepClone()
            };
            if (groupId is not null) entry["groupId"] = groupId;
            StampTiming(entry, timing);
            entry["logicalOrder"] = _logicalOrder++;
            _patternTestimony.Add(entry);
        }

        private string ObservedPathDigest()
        {
            using var stream = new MemoryStream();
            using (var writer = new Utf8JsonWriter(stream, new JsonWriterOptions
            {
                Indented = false,
                Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
            }))
            {
                writer.WriteStartObject();
                writer.WritePropertyName("cells");
                writer.WriteStartArray();
                foreach (var cell in _cellTestimony)
                {
                    writer.WriteStartObject();
                    writer.WriteString("cellId", cell?["cellId"]?.GetValue<string>() ?? string.Empty);
                    writer.WriteString("cellExecutionId", cell?["cellExecutionId"]?.GetValue<string>() ?? string.Empty);
                    writer.WriteEndObject();
                }
                writer.WriteEndArray();
                writer.WritePropertyName("edges");
                writer.WriteStartArray();
                foreach (var edge in _edgeTestimony)
                    writer.WriteStringValue(edge?["edgeId"]?.GetValue<string>() ?? string.Empty);
                writer.WriteEndArray();
                writer.WriteEndObject();
            }
            return "sha256:" + Convert.ToHexString(SHA256.HashData(stream.ToArray())).ToLowerInvariant();
        }

        private static (DateTimeOffset StartedAt, long StartedMono) SampleTiming() =>
            (DateTimeOffset.UtcNow, Stopwatch.GetTimestamp());

        private static string FormatTimestamp(DateTimeOffset value) =>
            value.ToString("yyyy-MM-dd'T'HH:mm:ss.fffffff'Z'", CultureInfo.InvariantCulture);

        private static void StampTiming(JsonObject entry, (DateTimeOffset StartedAt, long StartedMono) timing)
        {
            entry["startedAt"] = FormatTimestamp(timing.StartedAt);
            entry["completedAt"] = FormatTimestamp(DateTimeOffset.UtcNow);
            entry["durationMilliseconds"] = (Stopwatch.GetTimestamp() - timing.StartedMono) * 1000.0 / Stopwatch.Frequency;
        }

        private async ValueTask<PatternOutcome> StepCellAsync(ScenarioProgram program, string cellId, JsonNode? input, string? iterationId)
        {
            if (++_cellSteps > 100000) throw new InvalidOperationException("PROJECTED_CAPABILITY_WALK_DIVERGED");
            var timing = SampleTiming();
            if (!OperationsByCell.TryGetValue(cellId, out var operation))
                throw new InvalidOperationException("UNEXPECTED_CELL_EXECUTED: '" + cellId + "'.");
            var inputContractId = RouteText(operation, "inputContractId");
            if (inputContractId is not null && _admission is not null
                && !await _admission.AdmitsAsync(inputContractId, input, _options.CancellationToken).ConfigureAwait(false))
            {
                var rejected = new PatternOutcome(input?.DeepClone(), "INPUT_REJECTED", "rejected");
                RecordCell(cellId, operation, rejected, timing);
                return rejected;
            }
            var fixture = TryResolveFixtureOutcome(program, cellId, input);
            PatternOutcome outcome;
            if (fixture is not null) outcome = fixture;
            else if (DescentsByParent.TryGetValue(cellId, out var descent))
                outcome = await RunDescentAsync(program, descent, input).ConfigureAwait(false);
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
            RecordCell(cellId, operation, outcome, timing);
            return outcome;
        }

        private async ValueTask<PatternOutcome> RunDescentAsync(ScenarioProgram program, JsonObject pattern, JsonNode? input)
        {
            var decomposition = pattern["decomposition"] as JsonObject ?? new JsonObject();
            var outcome = new PatternOutcome(input?.DeepClone());
            foreach (var entry in decomposition["entryCellIds"]?.AsArray() ?? new JsonArray())
            {
                outcome = await StepCellAsync(program, entry!.GetValue<string>(), outcome.Value, null).ConfigureAwait(false);
                if (!string.Equals(outcome.Disposition, "completed", StringComparison.Ordinal)) return outcome;
            }
            foreach (var exit in decomposition["exitCellIds"]?.AsArray() ?? new JsonArray())
            {
                outcome = await StepCellAsync(program, exit!.GetValue<string>(), outcome.Value, null).ConfigureAwait(false);
                if (!string.Equals(outcome.Disposition, "completed", StringComparison.Ordinal)) return outcome;
            }
            return outcome;
        }

        private async ValueTask<PatternOutcome> InvokeNonExpressionAsync(string cellId, JsonObject operation, JsonNode? input)
        {
            if (string.Equals(operation["altitude"]?.GetValue<string>(), "physical", StringComparison.Ordinal))
                return new PatternOutcome(input?.DeepClone());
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

        private bool HasDeclaredFixtureOutcome(ScenarioProgram program, string cellId, JsonNode? input)
        {
            var portId = OperationsByCell.TryGetValue(cellId, out var operation) && operation["portId"] is JsonValue portValue
                ? portValue.GetValue<string>() : null;
            var scenarioId = string.Equals(cellId, program.TerminalCellId, StringComparison.Ordinal) ? program.ScenarioId : null;
            return (scenarioId is not null && _options.GraphOutcomes?[scenarioId] is not null)
                || _options.GraphOutcomes?[cellId] is not null
                || (portId is not null && _options.PortOutcomes?[portId] is not null);
        }

        private PatternOutcome? TryResolveFixtureOutcome(ScenarioProgram program, string cellId, JsonNode? input)
        {
            var portId = OperationsByCell.TryGetValue(cellId, out var operation) && operation["portId"] is JsonValue portValue
                ? portValue.GetValue<string>() : null;
            var scenarioId = string.Equals(cellId, program.TerminalCellId, StringComparison.Ordinal) ? program.ScenarioId : null;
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

        private void RecordCell(string cellId, JsonObject operation, PatternOutcome outcome, (DateTimeOffset StartedAt, long StartedMono) timing)
        {
            var occurrence = _occurrenceByCell.TryGetValue(cellId, out var current) ? current : 0;
            _occurrenceByCell[cellId] = occurrence + 1;
            var altitude = operation["altitude"]?.GetValue<string>() ?? "mechanic";
            var entry = new JsonObject
            {
                ["cellId"] = cellId,
                ["cellAltitude"] = altitude,
                ["cellExecutionId"] = _rootExecutionId + ":" + cellId + ":" + occurrence,
                ["occurrenceId"] = _rootExecutionId + ":" + cellId + ":" + occurrence,
                ["outcomeVariant"] = outcome.Variant,
                ["outcomeDigest"] = CanonicalDigest(outcome.Value),
                ["disposition"] = outcome.Disposition,
                ["providerProfileId"] = operation["providerProfileId"]?.DeepClone(),
                ["logicalOrder"] = _logicalOrder++
            };
            StampTiming(entry, timing);
            if (string.Equals(altitude, "provider", StringComparison.Ordinal) || string.Equals(altitude, "physical", StringComparison.Ordinal))
            {
                var evidence = BoundedProviderEvidence(outcome.Value);
                if (evidence is not null) entry["providerEvidence"] = evidence;
            }
            _cellTestimony.Add(entry);
        }

        private static JsonObject? BoundedProviderEvidence(JsonNode? value)
        {
            if (value is not JsonObject record) return null;
            var evidence = new JsonObject();
            var reachedStage = record["reachedStage"]?.GetValue<string>();
            if (reachedStage is not null && IsProviderEvidenceToken(reachedStage)) evidence["reachedStage"] = reachedStage;
            if (record["exchangeCount"] is JsonValue countValue && countValue.TryGetValue<int>(out var exchangeCount) && exchangeCount >= 0)
                evidence["exchangeCount"] = exchangeCount;
            var transportDisposition = record["transportDisposition"]?.GetValue<string>();
            if (transportDisposition is not null && IsProviderEvidenceToken(transportDisposition)) evidence["transportDisposition"] = transportDisposition;
            if (record["redactionVerified"] is JsonValue redactionValue && redactionValue.TryGetValue<bool>(out var redactionVerified))
                evidence["redactionVerified"] = redactionVerified;
            return evidence.Count > 0 ? evidence : null;
        }

        private static bool IsProviderEvidenceToken(string value)
        {
            if (value.Length == 0 || !char.IsLetterOrDigit(value[0])) return false;
            foreach (var character in value)
                if (!char.IsLetterOrDigit(character) && character != '.' && character != '_' && character != ':' && character != '-')
                    return false;
            return true;
        }

        private static string CanonicalDigest(JsonNode? value)
        {
            using var stream = new MemoryStream();
            using (var writer = new Utf8JsonWriter(stream, new JsonWriterOptions
            {
                Indented = false,
                Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
            }))
            {
                WriteCanonical(writer, value);
            }
            return "sha256:" + Convert.ToHexString(SHA256.HashData(stream.ToArray())).ToLowerInvariant();
        }

        private static void WriteCanonical(Utf8JsonWriter writer, JsonNode? value)
        {
            switch (value)
            {
                case null:
                    writer.WriteNullValue();
                    break;
                case JsonObject source:
                    writer.WriteStartObject();
                    foreach (var field in source.OrderBy(item => item.Key, StringComparer.Ordinal))
                    {
                        writer.WritePropertyName(field.Key);
                        WriteCanonical(writer, field.Value);
                    }
                    writer.WriteEndObject();
                    break;
                case JsonArray array:
                    writer.WriteStartArray();
                    foreach (var item in array) WriteCanonical(writer, item);
                    writer.WriteEndArray();
                    break;
                case JsonValue scalar:
                    scalar.WriteTo(writer);
                    break;
                default:
                    writer.WriteNullValue();
                    break;
            }
        }

        private JsonObject Compose(JsonArray executions, PatternOutcome final)
        {
            var disposition = string.Equals(final.Disposition, "completed", StringComparison.Ordinal) ? "terminated" : final.Disposition;
            return new JsonObject
            {
                ["disposition"] = disposition,
                ["outcome"] = final.Value?.DeepClone(),
                ["outcomeVariant"] = final.Variant,
                ["executions"] = executions,
                ["observations"] = new JsonArray(),
                ["graphExecution"] = new JsonObject
                {
                    ["disposition"] = final.Disposition,
                    ["outcome"] = final.Value?.DeepClone(),
                    ["outcomeVariant"] = final.Variant,
                    ["cellTestimony"] = _cellTestimony,
                    ["edgeTestimony"] = _edgeTestimony,
                    ["resolverTestimony"] = _patternTestimony,
                    ["observedPathDigest"] = ObservedPathDigest()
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
            foreach (var program in ScenarioPrograms.Values)
                foreach (var node in program.Projection["routes"]!.AsArray())
                {
                    var route = node!.AsObject();
                    declaredRoutes.Add(RouteKey(route["fromCellId"]!.GetValue<string>(), route["toCellId"]!.GetValue<string>()));
                }
            foreach (var routes in ScenarioRoutesById.Values)
                foreach (var route in routes)
                {
                    var fromCellId = RouteText(route, "fromCellId");
                    var toCellId = RouteText(route, "toCellId");
                    if (fromCellId is not null && toCellId is not null) declaredRoutes.Add(RouteKey(fromCellId, toCellId));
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
    if (codegenPatterns.length === 0) return body;
    return this.spliceCodegenPatterns(body, codegenPatterns);
  }

  private spliceCodegenPatterns(body: string, patterns: readonly ExecutionPattern[]): string {
    const cases = patterns
      .map((pattern, index) => `            ${literal(pattern.patternId)} => RunPattern${index}(input, operations, context.Cancelled),`)
      .join("\n");
    const methods = patterns
      .map((pattern, index) => this.emitCsharpCodegenPattern(pattern, index))
      .join("\n\n");
    const codegenClass = [
      "internal static class ExecutionPatternCodegen",
      "{",
      "    public static ValueTask<PatternOutcome> Run(ExecutionPattern pattern, JsonNode? input, ExecutionPatternContext context)",
      "    {",
      "        var operations = new Dictionary<string, Func<JsonNode?, ValueTask<PatternOutcome>>>(StringComparer.Ordinal);",
      "        foreach (var cellId in pattern.ParticipantCellIds)",
      "            operations[cellId] = value => context.Step(cellId, value, null);",
      "        if (pattern.Decisions is not null)",
      "            foreach (var decision in pattern.Decisions)",
      "                if (!string.IsNullOrEmpty(decision.Field) && !operations.ContainsKey(decision.Field))",
      "                    operations[decision.Field] = value => context.Step(decision.Field, value, null);",
      "        return pattern.PatternId switch",
      "        {",
      cases,
      "            _ => throw new InvalidOperationException(\"EXECUTION_PATTERN_CODEGEN_MISSING: '\" + pattern.PatternId + \"'.\")",
      "        };",
      "    }",
      "",
      methods,
      "}",
      ""
    ].join("\n");
    const resolverAnchor = [
      "        var pattern = ExecutionPatternJson.Read(patternNode);",
      "        return pattern.PatternType switch"
    ].join("\n");
    const replacement = [
      "        var pattern = ExecutionPatternJson.Read(patternNode);",
      "        if (string.Equals(patternNode[\"mode\"]?.GetValue<string>(), \"codegen\", StringComparison.Ordinal))",
      "            return ExecutionPatternCodegen.Run(pattern, input, context);",
      "        return pattern.PatternType switch"
    ].join("\n");
    if (!body.includes(resolverAnchor)) {
      throw new Error("CAPABILITY_EXECUTION_EMITTER_CODEGEN_ANCHOR_MISSING");
    }
    return `${body.replace(resolverAnchor, replacement)}\n${codegenClass}`;
  }

  private csharpCodegenBranchLines(participants: readonly string[], field: string, indent: string): readonly string[] {
    return [
      `${indent}branchField = ${literal(field)};`,
      participants.includes(field)
        ? `${indent}branch = await operations[${literal(field)}](routed.Value).ConfigureAwait(false);`
        : `${indent}branch = routed;`
    ];
  }

  private emitCsharpCodegenPattern(pattern: ExecutionPattern, index: number): string {
    const header = [
      `    private static async ValueTask<PatternOutcome> RunPattern${index}(`,
      "        JsonNode? input,",
      "        IReadOnlyDictionary<string, Func<JsonNode?, ValueTask<PatternOutcome>>> operations,",
      "        Func<bool>? cancelled = null)",
      "    {"
    ];
    if (pattern.patternType === "sequence") {
      const lines = [
        ...header,
        "        var current = input;",
        "        var outcome = new PatternOutcome(input);"
      ];
      for (const cellId of pattern.participantCellIds) {
        lines.push(
          `        outcome = await operations[${literal(cellId)}](current).ConfigureAwait(false);`,
          "        if (!string.Equals(outcome.Disposition, \"completed\", StringComparison.Ordinal)) return outcome;",
          "        current = outcome.Value;"
        );
      }
      lines.push("        return outcome;", "    }");
      return lines.join("\n");
    }
    if (pattern.patternType === "selection") {
      const participants = pattern.participantCellIds;
      if (participants.length === 0) throw new Error(`SELECTION_BRANCH_UNMATCHED: '${pattern.patternId}'.`);
      const lines = [
        ...header,
        `        var routed = await operations[${literal(participants[0]!)}](input).ConfigureAwait(false);`,
        "        if (!string.Equals(routed.Disposition, \"completed\", StringComparison.Ordinal)) return routed;",
        "        PatternOutcome branch;",
        "        string branchField;",
        "        switch (routed.Variant)",
        "        {"
      ];
      const claimed = new Set<string>();
      for (const decision of pattern.decisions) {
        for (const value of decision.values ?? []) {
          if (typeof value !== "string" || !claimed.add(value)) continue;
          lines.push(`            case ${literal(value)}:`);
          lines.push(...this.csharpCodegenBranchLines(participants, decision.field, "                "));
          lines.push("                break;");
        }
      }
      const defaultDecisionId = pattern.selection?.defaultDecisionId;
      const defaultDecision = pattern.decisions.find((decision) => decision.default === true) ?? (typeof defaultDecisionId === "string"
        ? pattern.decisions.find((decision) => decision.field === defaultDecisionId)
        : undefined);
      lines.push("            default:");
      if (defaultDecision === undefined) {
        lines.push(`                throw new InvalidOperationException(${literal(`SELECTION_BRANCH_UNMATCHED: '${pattern.patternId}'.`)});`);
      } else {
        lines.push(...this.csharpCodegenBranchLines(participants, defaultDecision.field, "                "));
        lines.push("                break;");
      }
      lines.push(
        "        }",
        "        var routes = new List<string> { branchField };",
        "        if (branch.Routes is not null) routes.AddRange(branch.Routes);",
        "        return new PatternOutcome(branch.Value, branch.Variant, branch.Disposition, routes);",
        "    }"
      );
      return lines.join("\n");
    }
    if (pattern.patternType === "recurrence") {
      const recurrence = pattern.recurrence;
      const continuations = Array.isArray(recurrence?.continuationVariants) ? recurrence.continuationVariants : [];
      if (recurrence === undefined || continuations.length === 0 ||
          typeof recurrence.stopVariant !== "string" ||
          !Number.isInteger(recurrence.maximumIterations) || recurrence.maximumIterations < 1 ||
          !["immediate", "route-cancelled", "complete-current"].includes(recurrence.cancellationPolicy)) {
        throw new Error(`RECURRENCE_BOUND_EXCEEDED: '${pattern.patternId}'.`);
      }
      const operations = pattern.participantCellIds.map((cellId) => `operations[${literal(cellId)}]`).join(", ");
      const continuationLiterals = continuations.map((variant) => literal(variant)).join(", ");
      const boundMessage = literal(`RECURRENCE_BOUND_EXCEEDED: '${pattern.patternId}'.`);
      return [
        ...header,
        "        static async ValueTask<PatternOutcome> StepThrough(",
        "            IReadOnlyList<Func<JsonNode?, ValueTask<PatternOutcome>>> stepOperations,",
        "            JsonNode? start)",
        "        {",
        "            var value = start;",
        "            var result = new PatternOutcome(start);",
        "            foreach (var step in stepOperations)",
        "            {",
        "                result = await step(value).ConfigureAwait(false);",
        "                if (!string.Equals(result.Disposition, \"completed\", StringComparison.Ordinal)) return result;",
        "                value = result.Value;",
        "            }",
        "            return result;",
        "        }",
        `        var participantOperations = new Func<JsonNode?, ValueTask<PatternOutcome>>[] { ${operations} };`,
        `        var continuations = new HashSet<string>(new[] { ${continuationLiterals} }, StringComparer.Ordinal);`,
        `        const string stopVariant = ${literal(recurrence.stopVariant)};`,
        `        const int maximumIterations = ${recurrence.maximumIterations};`,
        `        const string cancellationPolicy = ${literal(recurrence.cancellationPolicy)};`,
        "        var current = input;",
        "        var iterations = 0;",
        "        while (true)",
        "        {",
        "            if (cancelled is not null && cancelled())",
        "            {",
        "                if (string.Equals(cancellationPolicy, \"complete-current\", StringComparison.Ordinal))",
        "                {",
        "                    var completed = await StepThrough(participantOperations, current).ConfigureAwait(false);",
        "                    return new PatternOutcome(completed.Value, \"CANCELLED\", \"cancelled\");",
        "                }",
        "                return new PatternOutcome(current, \"CANCELLED\", \"cancelled\");",
        "            }",
        "            var outcome = await StepThrough(participantOperations, current).ConfigureAwait(false);",
        "            if (!string.Equals(outcome.Disposition, \"completed\", StringComparison.Ordinal) ||",
        "                string.Equals(outcome.Variant, stopVariant, StringComparison.Ordinal)) return outcome;",
        "            if (outcome.Variant is null || !continuations.Contains(outcome.Variant)) return outcome;",
        "            if (iterations >= maximumIterations)",
        `                throw new InvalidOperationException(${boundMessage});`,
        "            iterations++;",
        "            current = outcome.Value;",
        "        }",
        "    }"
      ].join("\n");
    }
    throw new Error(`CAPABILITY_PROJECTION_PATTERN_CODEGEN_UNRESOLVED: '${pattern.patternType}'`);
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
