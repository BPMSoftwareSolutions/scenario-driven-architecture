import path from "node:path";
import { pathToFileURL } from "node:url";
import type { ConsumerExecutionEmbodimentPlanV3, ExecutionCell } from "@sda/semantic-execution-graph-resolver";
import { sha256 } from "../../../primitives/sha256.js";
import type { ConsumerProjectionPlanFile } from "../../model/consumer-projection-plan.js";
import type { ConsumerInterfaceAuthority, JsonRecord } from "../../model/consumer-workspace-facts.js";
import type { CompiledOperation, ExecutionPattern, ExecutionPatternDecision, PatternRegistration } from "../../../projection/model/execution-pattern.js";
import { emitExpression, expressionPrelude } from "../expression-emitter.js";
import type { MechanicRegistry } from "../mechanic-registry.js";
import { bindCapabilityExecution, resolveCodegenPatternRegistration } from "../pattern-binder.js";

export interface CapabilityExecutionEmitterInput {
  readonly repositoryRoot: string;
  readonly workspaceRoot: string;
  readonly plan: ConsumerExecutionEmbodimentPlanV3;
  readonly registry: MechanicRegistry;
  readonly fixtures: JsonRecord;
  readonly interfaceAuthority: ConsumerInterfaceAuthority;
  readonly sourcePointers: readonly string[];
  readonly codegenPatterns?: readonly string[];
}

interface OperationDescriptor {
  readonly operationId: string;
  readonly cellId: string;
  readonly altitude: string;
  readonly mechanicId: string;
  readonly providerProfileId?: string;
  readonly providerModule?: string;
  readonly providerModuleRef?: string;
  readonly providerExport?: string;
  readonly invocation?: string;
  readonly factory?: boolean;
  readonly sourceUnit?: string;
  readonly composition?: string;
  readonly semanticAddress?: string;
  readonly outcomeVariants?: readonly string[];
  readonly configuration?: JsonRecord;
  readonly expression?: unknown;
}

interface ScenarioDescriptor {
  readonly scenarioId: string;
  readonly scenarioCellId: string;
  readonly exitCellId: string;
  readonly inputContractId: string;
  readonly outcomeContractId: string;
  readonly outcomeVariants: readonly string[];
}

interface BindingProjectorDescriptor {
  readonly bindingAuthorityId: string;
  readonly mechanicId: string;
  readonly providerProfileId?: string;
  readonly providerModule?: string;
  readonly providerModuleRef?: string;
  readonly providerExport?: string;
  readonly invocation?: string;
  readonly factory?: boolean;
  readonly composition?: string;
  readonly sourceUnit?: string;
  readonly expression?: unknown;
  readonly configuration?: JsonRecord;
}

function json(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function literal(value: unknown): string {
  return JSON.stringify(value) ?? "null";
}

function entry(relativePath: string, content: string, sourcePointers: readonly string[]): ConsumerProjectionPlanFile {
  return Object.freeze({ relativePath, content, digest: sha256(content), sourcePointers, target: "node" as const });
}

function record(value: unknown, label: string): JsonRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`CAPABILITY_EXECUTION_EMITTER_INVALID_${label}`);
  }
  return value as JsonRecord;
}

function optionalRecord(value: unknown): JsonRecord | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : undefined;
}

function text(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`CAPABILITY_EXECUTION_EMITTER_INVALID_${label}`);
  }
  return value;
}

function semanticId(value: string): string {
  const normalized = value
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, ".")
    .replace(/^[._:-]+/, "")
    .replace(/[._:-]+$/, "");
  return (normalized.length > 0 ? normalized : "value").slice(0, 200);
}

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function uniqueSorted(values: readonly string[]): readonly string[] {
  return Object.freeze([...new Set(values)].sort(compare));
}

const SCENARIO_CELL_PREFIX = "cell:scenario:";

export class CapabilityExecutionEmitter {
  emit(input: CapabilityExecutionEmitterInput): readonly ConsumerProjectionPlanFile[] {
    const { plan, registry } = input;
    const graph = plan.canonicalGraph;
    const bound = bindCapabilityExecution(graph as unknown as JsonRecord, {
      target: "node",
      ...(input.codegenPatterns ? { codegenPatterns: input.codegenPatterns } : {})
    });
    const codegenPatterns = bound.patternCatalog.patterns.filter((pattern) => pattern.mode === "codegen");
    for (const pattern of codegenPatterns) {
      resolveCodegenPatternRegistration(input.repositoryRoot, registry, "node", pattern.patternType);
    }
    const codegenPatternTypes = new Set(codegenPatterns.map((pattern) => pattern.patternType));
    const executePatternTypes = new Set(bound.patternCatalog.patterns
      .filter((pattern) => pattern.mode !== "codegen")
      .map((pattern) => pattern.patternType));
    const projectedNodeDir = path.join(input.workspaceRoot, "projected", "node");
    const moduleReference = (repositoryRelative: string): string => {
      const absolute = path.resolve(input.repositoryRoot, repositoryRelative);
      const relative = path.relative(projectedNodeDir, absolute).replaceAll("\\", "/");
      if (relative.length === 0 || path.isAbsolute(relative)) return pathToFileURL(absolute).href;
      return relative.startsWith(".") ? relative : `./${relative}`;
    };

    const cellsById = new Map<string, ExecutionCell>(graph.cells.map((cell) => [cell.cellId, cell]));
    const descriptors = bound.operations
      .map((operation) => this.describeOperation(operation, cellsById, registry, moduleReference))
      .sort((left, right) => compare(text(left.operationId, "OPERATION_ID"), text(right.operationId, "OPERATION_ID")));
    const scenarios = this.describeScenarios(graph, bound.carrier);
    const rootScenarioId = typeof graph.rootCellId === "string" && graph.rootCellId.startsWith(SCENARIO_CELL_PREFIX)
      ? semanticId(graph.rootCellId.slice(SCENARIO_CELL_PREFIX.length))
      : undefined;
    const bindingDescriptors = this.describeBindings(plan.bindingAuthorities ?? [], registry, moduleReference);
    const cellContracts = Object.freeze(Object.fromEntries(graph.cells.map((cell) => [cell.cellId, Object.freeze({
      inputContractId: cell.input.contractId,
      outcomeContractId: cell.outcome.contractId
    })])));

    const authorityPointers = uniqueSorted([
      ...(graph.authority.sourceRefs ?? []),
      ...input.sourcePointers
    ]);
    const sourcePointerFallback = authorityPointers.length > 0 ? authorityPointers : [`capability:${plan.capabilityId}`];
    const executionPointers = uniqueSorted([
      ...authorityPointers,
      ...Object.values(plan.sourceMap).flat()
    ]);

    const carrierDocument = json(this.enrichCarrier(bound.carrier, graph));
    const patternDocument = json(bound.patternCatalog);
    const operationsDocument = json({
      documentType: "capability-execution-operations.v1",
      capabilityId: bound.carrier && typeof bound.carrier === "object" && "capabilityId" in bound.carrier
        ? (bound.carrier as JsonRecord).capabilityId
        : plan.capabilityId,
      operations: descriptors,
      scenarios,
      ...(rootScenarioId !== undefined ? { rootScenarioId } : {}),
      cellContracts,
      conformanceClosures: [...(plan.conformanceClosures ?? [])]
    });
    const contractsDocument = json(plan.contractCatalog ?? {});
    const bindingsDocument = json([...(plan.bindingAuthorities ?? [])].sort((left, right) => {
      const leftId = text((left as JsonRecord).id, "BINDING_AUTHORITY_ID");
      const rightId = text((right as JsonRecord).id, "BINDING_AUTHORITY_ID");
      return compare(leftId, rightId);
    }));

    const operationsModule = this.renderOperationsModule({
      descriptors,
      bindingDescriptors,
      cellContracts,
      nativePrimitivesReference: moduleReference(`${registry.providerModuleRoot}/native-mechanic-primitives.mjs`)
    });
    const body = this.renderExecutionBody({
      registry,
      moduleReference,
      patternResolvers: registry.executionPatternRegistrations.filter((resolver) =>
        !codegenPatternTypes.has(resolver.patternType) || executePatternTypes.has(resolver.patternType)),
      codegenPatterns,
      nativePrimitivesReference: moduleReference(`${registry.providerModuleRoot}/native-mechanic-primitives.mjs`)
    });
    const runtime = this.renderRuntime();
    const query = this.renderQuery();
    const test = this.renderProjectedTest();
    const files: ConsumerProjectionPlanFile[] = [
      entry("node/capability-carrier.json", carrierDocument, executionPointers),
      entry("node/execution-operations.json", operationsDocument, executionPointers),
      entry("node/execution-patterns.json", patternDocument, executionPointers),
      entry("node/capability-contracts.json", contractsDocument, executionPointers),
      entry("node/capability-bindings.json", bindingsDocument, executionPointers),
      entry("node/capability-operations.generated.mjs", operationsModule, executionPointers),
      entry("node/capability-execution.generated.mjs", body, executionPointers),
      entry("node/capability-runtime.generated.mjs", runtime, sourcePointerFallback),
      entry("node/conformance-query.generated.mjs", query, sourcePointerFallback),
      entry("node/capability.projected.test.mjs", test, sourcePointerFallback)
    ];
    for (const binding of input.interfaceAuthority.interfaces.filter((candidate) => candidate.kind === "cli")) {
      files.push(entry(`node/${binding.interfaceId}.generated.mjs`, this.renderCli(), sourcePointerFallback));
    }
    return Object.freeze(files.sort((left, right) => left.relativePath.localeCompare(right.relativePath)));
  }

  private describeOperation(operation: CompiledOperation, cellsById: ReadonlyMap<string, ExecutionCell>,
      registry: MechanicRegistry, moduleReference: (repositoryRelative: string) => string): OperationDescriptor {
    const cell = cellsById.get(operation.cellId);
    const configuration = optionalRecord(cell?.execution.configuration);
    const resolution = registry.resolve(operation.mechanicId, configuration);
    const providerModule = resolution.portModule.length > 0 ? resolution.portModule : resolution.profileModule;
    const providerExport = resolution.portExport.length > 0 ? resolution.portExport : resolution.profileExport;
    return Object.freeze({
      operationId: operation.operationId,
      cellId: operation.cellId,
      altitude: operation.altitude,
      mechanicId: operation.mechanicId,
      providerProfileId: resolution.profileId,
      ...(providerModule.length > 0 ? { providerModule, providerModuleRef: moduleReference(providerModule) } : {}),
      ...(providerExport.length > 0 ? { providerExport } : {}),
      invocation: resolution.invocation,
      factory: resolution.factory === true,
      sourceUnit: resolution.sourceUnit,
      ...(resolution.composition !== undefined ? { composition: resolution.composition } : {}),
      ...(cell !== undefined ? { semanticAddress: cell.semanticAddress, outcomeVariants: [...(cell.outcome.variants ?? [])] } : {}),
      ...(configuration !== undefined ? { configuration } : {}),
      ...(operation.expression !== undefined ? { expression: operation.expression } : {})
    });
  }

  private describeScenarios(graph: ConsumerExecutionEmbodimentPlanV3["canonicalGraph"],
      carrier: unknown): readonly ScenarioDescriptor[] {
    const carrierRecord = record(carrier, "CARRIER");
    const scenarioCells = Array.isArray(carrierRecord.scenarioCells) ? carrierRecord.scenarioCells : [];
    return Object.freeze(scenarioCells.map((scenarioValue) => {
      const scenario = record(scenarioValue, "SCENARIO_CELL");
      const scenarioId = text(scenario.scenarioId, "SCENARIO_ID");
      const graphScenarioCell = graph.cells.find((candidate) =>
        candidate.altitude === "scenario" && semanticId(candidate.cellId.startsWith(SCENARIO_CELL_PREFIX)
          ? candidate.cellId.slice(SCENARIO_CELL_PREFIX.length)
          : candidate.cellId) === scenarioId);
      const scenarioCellId = graphScenarioCell?.cellId ?? `${SCENARIO_CELL_PREFIX}${scenarioId}`;
      const decomposition = graph.decompositions.find((candidate) => candidate.parentCellId === scenarioCellId);
      const exitCellIds = decomposition?.exitCellIds ?? [];
      const exitCellId = exitCellIds.length > 0 ? exitCellIds[exitCellIds.length - 1]! : scenarioCellId;
      return Object.freeze({
        scenarioId,
        scenarioCellId,
        exitCellId,
        inputContractId: graphScenarioCell?.input.contractId ?? "",
        outcomeContractId: graphScenarioCell?.outcome.contractId ?? "",
        outcomeVariants: Object.freeze([...(graphScenarioCell?.outcome.variants ?? [])])
      });
    }).sort((left, right) => compare(left.scenarioId, right.scenarioId)));
  }

  private describeBindings(authorities: readonly JsonRecord[], registry: MechanicRegistry,
      moduleReference: (repositoryRelative: string) => string): readonly BindingProjectorDescriptor[] {
    return Object.freeze(authorities.map((authority) => {
      const bindingAuthorityId = text(authority.id, "BINDING_AUTHORITY_ID");
      const binding = optionalRecord(authority.binding);
      if (binding === undefined) throw new Error(`CAPABILITY_EXECUTION_EMITTER_BINDING_UNREALIZED: '${bindingAuthorityId}'`);
      const mechanicId = text(binding.platformCapabilityId, "PLATFORM_CAPABILITY_ID");
      const configuration = optionalRecord(binding.configuration) ?? {};
      const resolution = registry.resolve(mechanicId, configuration);
      const providerModule = resolution.portModule.length > 0 ? resolution.portModule : resolution.profileModule;
      const providerExport = resolution.portExport.length > 0 ? resolution.portExport : resolution.profileExport;
      const expression = optionalRecord(configuration.expression);
      return Object.freeze({
        bindingAuthorityId,
        mechanicId,
        providerProfileId: resolution.profileId,
        ...(providerModule.length > 0 ? { providerModule, providerModuleRef: moduleReference(providerModule) } : {}),
        ...(providerExport.length > 0 ? { providerExport } : {}),
        invocation: resolution.invocation,
        factory: resolution.factory === true,
        sourceUnit: resolution.sourceUnit,
        ...(resolution.composition !== undefined ? { composition: resolution.composition } : {}),
        ...(expression !== undefined ? { expression } : {}),
        ...(Object.keys(configuration).length > 0 ? { configuration } : {})
      });
    }).sort((left, right) => compare(left.bindingAuthorityId, right.bindingAuthorityId)));
  }

  private enrichCarrier(carrier: unknown, graph: ConsumerExecutionEmbodimentPlanV3["canonicalGraph"]): JsonRecord {
    const carrierRecord = record(carrier, "CARRIER");
    const edgeByRoute = new Map<string, JsonRecord>();
    for (const edge of graph.edges) {
      const key = `${semanticId(edge.from.cellId)}\u0000${semanticId(edge.to.cellId)}`;
      if (!edgeByRoute.has(key)) edgeByRoute.set(key, edge as unknown as JsonRecord);
    }
    const enrichRoute = (routeValue: unknown, defaultFrom?: string): unknown => {
      const route = optionalRecord(routeValue);
      if (route === undefined) return routeValue;
      const from = typeof route.fromCellId === "string"
        ? route.fromCellId
        : defaultFrom;
      const to = typeof route.toCellId === "string"
        ? route.toCellId
        : typeof route.targetScenarioId === "string" ? `${SCENARIO_CELL_PREFIX}${route.targetScenarioId}` : undefined;
      const edge = from !== undefined && to !== undefined
        ? edgeByRoute.get(`${semanticId(from)}\u0000${semanticId(to)}`)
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
    const enrichScope = (scopeValue: unknown, defaultFrom?: string): JsonRecord => {
      const scope = record(scopeValue, "CARRIER_SCOPE");
      return Object.freeze({
        ...scope,
        routes: Object.freeze(Array.isArray(scope.routes) ? scope.routes.map((route) => enrichRoute(route, defaultFrom)) : [])
      });
    };
    const scopes = (value: unknown): readonly JsonRecord[] => Array.isArray(value) ? value.map((item) => record(item, "CARRIER_SCOPE")) : [];
    return Object.freeze({
      ...carrierRecord,
      scenarioCells: Object.freeze(scopes(carrierRecord.scenarioCells).map((scenario) => enrichScope(scenario,
        typeof scenario.scenarioId === "string" ? `${SCENARIO_CELL_PREFIX}${scenario.scenarioId}` : undefined))),
      eventExecutionProjections: Object.freeze(scopes(carrierRecord.eventExecutionProjections).map((projection) => enrichScope(projection))),
      mechanicCircuits: Object.freeze(scopes(carrierRecord.mechanicCircuits).map((circuit) => enrichScope(circuit))),
      providerCircuits: Object.freeze(scopes(carrierRecord.providerCircuits).map((circuit) => enrichScope(circuit)))
    });
  }

  private renderOperationsModule(options: {
    readonly descriptors: readonly OperationDescriptor[];
    readonly bindingDescriptors: readonly BindingProjectorDescriptor[];
    readonly cellContracts: Readonly<Record<string, JsonRecord>>;
    readonly nativePrimitivesReference: string;
  }): string {
    const lines: string[] = [
      "// GENERATED CAPABILITY OPERATIONS. Do not hand-edit.",
      "import crypto from \"node:crypto\";",
      "import fs from \"node:fs\";",
      `import { bindValueAt, valueAt } from ${literal(options.nativePrimitivesReference)};`,
      "",
      "const descriptorDocument = JSON.parse(fs.readFileSync(new URL(\"./execution-operations.json\", import.meta.url), \"utf8\"));",
      "const descriptors = Array.isArray(descriptorDocument.operations) ? descriptorDocument.operations : [];",
      `export const cellContracts = Object.freeze(${JSON.stringify(options.cellContracts)});`,
      "",
      expressionPrelude().trimEnd(),
      "",
      "async function invokeDeclaredOperation(descriptor, input, context) {",
      "  const configuration = descriptor && descriptor.configuration && typeof descriptor.configuration === \"object\" ? descriptor.configuration : {};",
      "  if (descriptor.sourceUnit === \"identity\") return input;",
      "  const binding = configuration.binding && typeof configuration.binding === \"object\" ? configuration.binding : undefined;",
      "  const sourceConfiguration = binding && binding.configuration && typeof binding.configuration === \"object\" ? binding.configuration : configuration;",
      "  if (descriptor.composition === \"declarative-value\") {",
      "    if (Object.hasOwn(sourceConfiguration, \"outcome\")) return structuredClone(sourceConfiguration.outcome);",
      "    throw new Error(\"CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '\" + descriptor.mechanicId + \"'.\");",
      "  }",
      "  if (descriptor.composition === \"declarative-output\") {",
      "    if (Object.hasOwn(sourceConfiguration, \"output\")) return structuredClone(sourceConfiguration.output);",
      "    throw new Error(\"CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '\" + descriptor.mechanicId + \"'.\");",
      "  }",
      "  if (sourceConfiguration.invocationCondition !== undefined) {",
      "    const condition = sourceConfiguration.invocationCondition;",
      "    if (!condition || typeof condition.path !== \"string\" || !Object.hasOwn(condition, \"equals\") || condition.whenFalse !== \"preserve-carrier\") {",
      "      throw new Error(\"DIRECT_PROVIDER_INVOCATION_CONDITION_INVALID\");",
      "    }",
      "    if (valueAt(input, condition.path) !== condition.equals) return structuredClone(input);",
      "  }",
      "  const providerModulePath = descriptor.providerModuleRef || descriptor.providerModule;",
      "  const providerExportName = descriptor.providerExport;",
      "  if (!providerModulePath || !providerExportName) throw new Error(\"CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '\" + descriptor.mechanicId + \"'.\");",
      "  const providerModule = await import(new URL(providerModulePath, import.meta.url).href);",
      "  const exported = providerModule[providerExportName];",
      "  if (typeof exported !== \"function\") throw new Error(\"CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '\" + descriptor.mechanicId + \"'.\");",
      "  const provider = descriptor.factory === true",
      "    ? exported({ readQuery: context && context.readQuery, databaseRoot: context && context.databaseRoot, effectContext: context && context.effectContext, bindingUrl: context && context.bindingUrl })",
      "    : exported;",
      "  if (descriptor.sourceUnit === \"declared-read\") return provider(input, context);",
      "  if (sourceConfiguration.requestPath === undefined && sourceConfiguration.resultPath === undefined) {",
      "    if (descriptor.invocation === \"url-context\") return provider(sourceConfiguration, input, context && context.bindingUrl);",
      "    if (descriptor.invocation === \"effects\") return provider(sourceConfiguration, input, context, context && context.effectContext);",
      "    return provider(sourceConfiguration, input, context, context && context.bindingUrl);",
      "  }",
      "  if (typeof sourceConfiguration.requestPath !== \"string\" || typeof sourceConfiguration.resultPath !== \"string\") {",
      "    throw new Error(\"DIRECT_PROVIDER_CARRIER_BINDING_INVALID\");",
      "  }",
      "  const request = valueAt(input, sourceConfiguration.requestPath);",
      "  if (request === undefined) throw new Error(\"DIRECT_PROVIDER_REQUEST_PATH_MISSING: '\" + sourceConfiguration.requestPath + \"'\");",
      "  const outcome = descriptor.invocation === \"effects\"",
      "    ? await provider(sourceConfiguration, request, context, context && context.effectContext)",
      "    : await provider(sourceConfiguration, request, context, context && context.bindingUrl);",
      "  return bindValueAt(input, sourceConfiguration.resultPath, outcome);",
      "}",
      "",
      "const operationDescriptorByCellId = Object.freeze(Object.fromEntries(descriptors.map((descriptor) => [descriptor.cellId, descriptor])));",
      "const scenarioByScenarioId = Object.freeze(Object.fromEntries((descriptorDocument.scenarios ?? []).map((scenario) => [scenario.scenarioId, scenario])));",
      "const scenarioByExitCellId = Object.freeze(Object.fromEntries((descriptorDocument.scenarios ?? []).map((scenario) => [scenario.exitCellId, scenario])));",
      "const rootScenarioId = typeof descriptorDocument.rootScenarioId === \"string\" ? descriptorDocument.rootScenarioId : undefined;",
      "const conformanceClosures = Object.freeze([...(descriptorDocument.conformanceClosures ?? [])]);",
      "",
      "export { conformanceClosures, operationDescriptorByCellId, rootScenarioId, scenarioByExitCellId, scenarioByScenarioId };",
      ""
    ];
    const implementationNames: string[] = [];
    options.descriptors.forEach((descriptor, index) => {
      const name = `operation${index}`;
      implementationNames.push(name);
      if (descriptor.altitude === "physical") {
        // The physical invocation is the effect provider call already performed
        // at the provider altitude; the physical cell carries the port
        // configuration and returns the effect outcome to the operation cell.
        lines.push(
          `export function ${name}(input, context) {`,
          "  return structuredClone(input);",
          "}",
          ""
        );
      } else if (descriptor.expression !== undefined) {
        const emitted = emitExpression(descriptor.expression);
        lines.push(
          `export function ${name}(input, context) {`,
          "  const scope = { input, root: context && context.rootInput !== undefined ? context.rootInput : input };",
          `  return (${emitted.expression});`,
          "}",
          ""
        );
      } else {
        lines.push(
          `export function ${name}(input, context) {`,
          `  return invokeDeclaredOperation(descriptors[${index}], input, context);`,
          "}",
          ""
        );
      }
    });
    lines.push(
      `const implementationByIndex = Object.freeze([${implementationNames.join(", ")}]);`,
      "export const operationFunctions = Object.freeze(Object.fromEntries(",
      "  descriptors.map((descriptor, index) => [descriptor.operationId, implementationByIndex[index]])",
      "));",
      `const bindingDescriptors = Object.freeze(${JSON.stringify(options.bindingDescriptors)});`,
      ""
    );
    const bindingNames: string[] = [];
    options.bindingDescriptors.forEach((descriptor, index) => {
      const name = `bindingProjector${index}`;
      bindingNames.push(name);
      if (descriptor.expression !== undefined) {
        const emitted = emitExpression(descriptor.expression);
        lines.push(
          `export function ${name}(input, context) {`,
          "  const scope = { input, root: context && context.rootInput !== undefined ? context.rootInput : input };",
          `  return (${emitted.expression});`,
          "}",
          ""
        );
      } else {
        lines.push(
          `export function ${name}(input, context) {`,
          `  return invokeDeclaredOperation(bindingDescriptors[${index}], input, context);`,
          "}",
          ""
        );
      }
    });
    lines.push(
      `const bindingImplementationByIndex = Object.freeze([${bindingNames.join(", ")}]);`,
      "export const bindingProjectorByAuthorityId = Object.freeze(Object.fromEntries(",
      "  bindingDescriptors.map((descriptor, index) => [descriptor.bindingAuthorityId, bindingImplementationByIndex[index]])",
      "));",
      ""
    );
    return `${lines.join("\n")}\n`;
  }

  private renderExecutionBody(options: {
    readonly registry: MechanicRegistry;
    readonly moduleReference: (repositoryRelative: string) => string;
    readonly patternResolvers: readonly PatternRegistration[];
    readonly codegenPatterns: readonly ExecutionPattern[];
    readonly nativePrimitivesReference: string;
  }): string {
    const resolverImportLines = options.patternResolvers
      .map((resolver, index) => `import { ${resolver.providerExport} as patternResolver${index} } from ${literal(options.moduleReference(`${options.registry.providerModuleRoot}/${resolver.providerModule}`))};`)
      .join("\n");
    const resolverEntries = options.patternResolvers
      .map((resolver, index) => `  [${literal(resolver.patternType)}, patternResolver${index}],`)
      .join("\n");
    const nativePrimitivesReference = literal(options.nativePrimitivesReference);
    const admissionProviderReference = literal(options.moduleReference(`${options.registry.providerModuleRoot}/schema-contract-admission-provider.mjs`));
    const body = String.raw`// GENERATED CAPABILITY EXECUTION BODY. Do not hand-edit.
import crypto from "node:crypto";
import fs from "node:fs";
import { createGovernedEffectContext, valueAt } from ${nativePrimitivesReference};
import { createSynchronousSchemaAdmission } from ${admissionProviderReference};
import {
  bindingProjectorByAuthorityId,
  cellContracts,
  conformanceClosures,
  operationDescriptorByCellId,
  operationFunctions,
  rootScenarioId,
  scenarioByExitCellId,
  scenarioByScenarioId
} from "./capability-operations.generated.mjs";
${resolverImportLines}

const carrier = JSON.parse(fs.readFileSync(new URL("./capability-carrier.json", import.meta.url), "utf8"));
const patternCatalog = JSON.parse(fs.readFileSync(new URL("./execution-patterns.json", import.meta.url), "utf8"));
const contractsDocument = JSON.parse(fs.readFileSync(new URL("./capability-contracts.json", import.meta.url), "utf8"));
const bindingsDocument = JSON.parse(fs.readFileSync(new URL("./capability-bindings.json", import.meta.url), "utf8"));
const contractAdmission = createSynchronousSchemaAdmission({ contracts: contractsDocument.contracts ?? {} });
const bindingAuthorityById = new Map((Array.isArray(bindingsDocument) ? bindingsDocument : []).map((authority) => [authority.id, authority]));
const patternResolverByType = new Map([
${resolverEntries}
]);

function loadWorkspaceFixtures() {
  try {
    return JSON.parse(fs.readFileSync(new URL("../fixtures/fixtures.json", import.meta.url), "utf8"));
  } catch {
    return { fixtureType: "consumer-capability-fixtures.v1", fixtures: [] };
  }
}

export const capabilityId = carrier.capabilityId;
export const fixtures = loadWorkspaceFixtures();
export const fixtureIds = (fixtures.fixtures ?? []).map((fixture) => fixture.fixtureId);

function semanticId(value) {
  const normalized = String(value)
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, ".")
    .replace(/^[._:-]+/, "")
    .replace(/[._:-]+$/, "");
  return (normalized.length > 0 ? normalized : "value").slice(0, 200);
}

const SCENARIO_CELL_PREFIX = "cell:scenario:";

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function canonicalJson(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value !== null && typeof value === "object") {
    return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}

function valueDigest(value) {
  const encoded = canonicalJson(value) ?? "null";
  return "sha256:" + crypto.createHash("sha256").update(encoded).digest("hex");
}

const PROVIDER_EVIDENCE_TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

function boundedProviderEvidence(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const evidence = {};
  if (typeof value.reachedStage === "string" && PROVIDER_EVIDENCE_TOKEN.test(value.reachedStage)) evidence.reachedStage = value.reachedStage;
  if (Number.isInteger(value.exchangeCount) && value.exchangeCount >= 0) evidence.exchangeCount = value.exchangeCount;
  if (typeof value.transportDisposition === "string" && PROVIDER_EVIDENCE_TOKEN.test(value.transportDisposition)) evidence.transportDisposition = value.transportDisposition;
  if (typeof value.redactionVerified === "boolean") evidence.redactionVerified = value.redactionVerified;
  return Object.keys(evidence).length > 0 ? Object.freeze(evidence) : undefined;
}

function patternOutcome(value, variant, disposition = "completed", routes = []) {
  return Object.freeze({
    value,
    ...(variant === undefined ? {} : { variant }),
    disposition,
    routes: Object.freeze([...routes])
  });
}

function inferVariant(value, descriptor) {
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  const variants = descriptor && Array.isArray(descriptor.outcomeVariants) ? descriptor.outcomeVariants : [];
  if (typeof value === "string" && variants.includes(value)) return value;
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    for (const key of ["outcomeVariant", "variant", "route", "disposition", "status", "kind"]) {
      if (typeof value[key] === "string") return value[key];
    }
  }
  return variants.length === 1 ? variants[0] : "SUCCESS";
}

function resolveFixtureGraphValue(value, catalog, stack = []) {
  if (Array.isArray(value)) return value.map((item) => resolveFixtureGraphValue(item, catalog, stack));
  if (!value || typeof value !== "object") return value;
  if (Object.keys(value).length === 1 && typeof value.$fixtureRef === "string") {
    const reference = value.$fixtureRef;
    if (!Object.hasOwn(catalog, reference)) throw new Error("FIXTURE_GRAPH_OUTCOME_REFERENCE_MISSING: '" + reference + "'.");
    if (stack.includes(reference)) throw new Error("FIXTURE_GRAPH_OUTCOME_REFERENCE_CYCLE: '" + [...stack, reference].join(" -> ") + "'.");
    return resolveFixtureGraphValue(catalog[reference], catalog, [...stack, reference]);
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveFixtureGraphValue(item, catalog, stack)]));
}

function fixturePortOutput(portId, declared, input) {
  const selected = declared && declared.byCarrierType ? declared.byCarrierType[input && input.carrierType] ?? declared : declared;
  if (!selected || typeof selected !== "object" || Array.isArray(selected)) throw new Error("FIXTURE_PORT_OUTCOME_INVALID: '" + portId + "'.");
  if (selected.status === "FAILURE") throw new Error(selected.error && selected.error.code ? selected.error.code : "FIXTURE_PORT_FAILURE: '" + portId + "'.");
  if (Object.hasOwn(selected, "output")) return structuredClone(selected.output);
  if (!Object.hasOwn(selected, "status")) return structuredClone(selected);
  throw new Error("FIXTURE_PORT_OUTPUT_MISSING: '" + portId + "'.");
}

function fixtureOverride(cellId, input, runtime) {
  const scenarioMeta = scenarioByExitCellId[cellId];
  const scenarioId = scenarioMeta && typeof scenarioMeta.scenarioId === "string" ? scenarioMeta.scenarioId : undefined;
  const graphOutcomes = runtime.options.graphOutcomes;
  const scenarioDeclared = scenarioId !== undefined && graphOutcomes ? graphOutcomes[scenarioId] : undefined;
  const cellDeclared = scenarioDeclared === undefined && graphOutcomes ? graphOutcomes[cellId] : undefined;
  const declared = scenarioDeclared !== undefined ? scenarioDeclared : cellDeclared;
  if (declared !== undefined) {
    const occurrenceKey = scenarioDeclared !== undefined ? scenarioId : cellId;
    const occurrence = runtime.fixtureOccurrence.get(occurrenceKey) ?? 0;
    runtime.fixtureOccurrence.set(occurrenceKey, occurrence + 1);
    const selected = Array.isArray(declared) ? declared[Math.min(occurrence, declared.length - 1)] : declared;
    if (!selected || typeof selected !== "object" || Array.isArray(selected)) throw new Error("FIXTURE_GRAPH_OUTCOME_INVALID: '" + occurrenceKey + "'.");
    const catalog = runtime.options.graphOutcomeCatalog ?? {};
    const referencedValue = typeof selected.outcomeRef === "string" ? catalog[selected.outcomeRef] : undefined;
    if (typeof selected.outcomeRef === "string" && referencedValue === undefined) throw new Error("FIXTURE_GRAPH_OUTCOME_REFERENCE_MISSING: '" + selected.outcomeRef + "'.");
    const fallback = input !== null && typeof input === "object" && !Array.isArray(input)
      ? { ...structuredClone(input), ...(selected.outcomeVariant ? { outcomeVariant: selected.outcomeVariant } : {}) }
      : input;
    const fixtureValue = resolveFixtureGraphValue(selected.outcomeValue ?? referencedValue ?? fallback, catalog);
    return patternOutcome(fixtureValue, selected.outcomeVariant, selected.disposition ?? "completed");
  }
  const descriptor = operationDescriptorByCellId[cellId];
  const configuration = descriptor ? descriptor.configuration : undefined;
  const portId = configuration && configuration.kind === "invoke-port" && typeof configuration.portId === "string"
    ? configuration.portId
    : descriptor && typeof descriptor.semanticAddress === "string" ? descriptor.semanticAddress.split("#/")[0] : undefined;
  const declaredPort = portId !== undefined && runtime.options.portOutcomes ? runtime.options.portOutcomes[portId] : undefined;
  if (declaredPort !== undefined) return patternOutcome(fixturePortOutput(portId, declaredPort, input));
  return undefined;
}

function admitContract(cellId, value, direction) {
  const declared = cellContracts[cellId];
  const contractId = declared ? declared[direction] : undefined;
  if (typeof contractId !== "string" || contractId.length === 0) return true;
  const contracts = contractsDocument.contracts;
  if (!contracts || typeof contracts !== "object" || !Object.hasOwn(contracts, contractId)) return true;
  return contractAdmission.admits(contractId, value) === true;
}

function admitScenarioContract(scenario, value, direction) {
  const contractId = scenario && typeof scenario[direction] === "string" ? scenario[direction] : "";
  if (contractId.length === 0) return true;
  const contracts = contractsDocument.contracts;
  if (!contracts || typeof contracts !== "object" || !Object.hasOwn(contracts, contractId)) return true;
  return contractAdmission.admits(contractId, value) === true;
}

const GROUP_PATTERN_TYPES = new Set(["selection", "broadcast", "join", "recurrence", "failure", "cancellation", "decomposition", "for-each"]);
const STRUCTURAL_PATTERN_TYPES = new Set(["selection", "broadcast", "join", "failure", "cancellation"]);
const STEP_BOUND = 100000;

function patternAnchor(pattern) {
  if (pattern.patternType === "decomposition") {
    const prefix = "decomposition:";
    return typeof pattern.patternId === "string" && pattern.patternId.startsWith(prefix) ? pattern.patternId.slice(prefix.length) : undefined;
  }
  if (pattern.patternType === "for-each") return pattern.patternId;
  if (pattern.patternType === "join" && pattern.join && typeof pattern.join.joinCellId === "string") return pattern.join.joinCellId;
  const participants = pattern.participantCellIds;
  return Array.isArray(participants) && participants.length > 0 ? participants[0] : undefined;
}

const groupedPatternByAnchor = new Map();
for (const pattern of patternCatalog.patterns ?? []) {
  if (!GROUP_PATTERN_TYPES.has(pattern.patternType)) continue;
  const anchor = patternAnchor(pattern);
  if (typeof anchor === "string" && !groupedPatternByAnchor.has(anchor)) groupedPatternByAnchor.set(anchor, pattern);
}

function groupedPatternAt(cellId) {
  return groupedPatternByAnchor.get(semanticId(cellId));
}

const semanticOperationCellIdByRef = Object.freeze(Object.fromEntries(
  Object.keys(operationDescriptorByCellId).map((cellId) => [semanticId(cellId), cellId])
));

function descentCellId(declaredCellId) {
  if (operationDescriptorByCellId[declaredCellId] !== undefined) return declaredCellId;
  return semanticOperationCellIdByRef[declaredCellId] ?? declaredCellId;
}

const carrierCellIds = new Set();
const carrierRouteKeys = new Set();
for (const projection of carrier.eventExecutionProjections ?? []) {
  for (const cell of projection.cells ?? []) carrierCellIds.add(cell.cellId);
  for (const route of projection.routes ?? []) carrierRouteKeys.add("route:" + route.fromCellId + "->" + route.toCellId);
}
for (const circuit of [...(carrier.mechanicCircuits ?? []), ...(carrier.providerCircuits ?? [])]) {
  for (const cell of circuit.cells ?? []) carrierCellIds.add(cell.cellId);
}
for (const scenario of carrier.scenarioCells ?? []) {
  const scenarioCellId = typeof scenario.scenarioCellId === "string" ? scenario.scenarioCellId : SCENARIO_CELL_PREFIX + scenario.scenarioId;
  for (const route of scenario.routes ?? []) {
    const fromCellId = typeof route.fromCellId === "string" ? route.fromCellId : scenarioCellId;
    const toCellId = typeof route.toCellId === "string"
      ? route.toCellId
      : typeof route.targetScenarioId === "string" ? SCENARIO_CELL_PREFIX + route.targetScenarioId : undefined;
    if (toCellId !== undefined) carrierRouteKeys.add("route:" + fromCellId + "->" + toCellId);
  }
}

function routeKind(route) {
  if (typeof route.edgeKind === "string" && route.edgeKind.length > 0) return route.edgeKind;
  if (typeof route.kind === "string" && route.kind.length > 0) return route.kind;
  return "sequence";
}

function routeIndex(routes) {
  const index = new Map();
  for (const route of routes ?? []) {
    if (!route || typeof route.fromCellId !== "string" || typeof route.toCellId !== "string") continue;
    const list = index.get(route.fromCellId) ?? [];
    list.push(route);
    index.set(route.fromCellId, list);
  }
  for (const list of index.values()) list.sort((left, right) => String(left.toCellId).localeCompare(String(right.toCellId)));
  return index;
}

function candidateRoutes(routes, outcome) {
  if (outcome.disposition === "failed" || outcome.disposition === "rejected") {
    return routes.filter((route) => routeKind(route) === "failure" ||
      (routeKind(route) === "selection" && route.selectsVariant === outcome.variant));
  }
  if (outcome.disposition === "cancelled") return routes.filter((route) => routeKind(route) === "cancellation");
  return routes.filter((route) => routeKind(route) !== "failure" && routeKind(route) !== "cancellation");
}

function selectionDefault(cellId, candidates) {
  const pattern = groupedPatternAt(cellId);
  const defaultDecisionId = pattern && pattern.patternType === "selection" && pattern.selection
    ? pattern.selection.defaultDecisionId : undefined;
  if (typeof defaultDecisionId !== "string") return undefined;
  return candidates.find((route) => route.toCellId === defaultDecisionId);
}

function sampleTiming() {
  return Object.freeze({ startedAt: new Date().toISOString(), startedMono: performance.now() });
}

function timingFields(timing) {
  return Object.freeze({
    startedAt: timing.startedAt,
    completedAt: new Date().toISOString(),
    durationMilliseconds: Math.round((performance.now() - timing.startedMono) * 1000) / 1000
  });
}

function recordPatternTestimony(runtime, pattern, groupId, timing) {
  runtime.testimony.patterns.push(Object.freeze({
    testimonyType: "pattern-execution-testimony.v1",
    patternType: pattern.patternType,
    patternId: pattern.patternId,
    ...(groupId !== undefined ? { groupId } : {}),
    ...timingFields(timing),
    logicalOrder: runtime.testimony.order++
  }));
}

function recordCellTestimony(cellId, outcome, runtime, timing) {
  const descriptor = operationDescriptorByCellId[cellId];
  const occurrence = runtime.occurrences.get(cellId) ?? 0;
  runtime.occurrences.set(cellId, occurrence + 1);
  const altitude = descriptor && typeof descriptor.altitude === "string" ? descriptor.altitude : "mechanic";
  const evidence = altitude === "provider" || altitude === "physical" ? boundedProviderEvidence(outcome.value) : undefined;
  runtime.testimony.cells.push(Object.freeze({
    testimonyType: "cell-execution-testimony.v1",
    cellId,
    cellAltitude: altitude,
    cellExecutionId: runtime.rootExecutionId + ":" + cellId + ":" + occurrence,
    providerProfileId: descriptor && typeof descriptor.providerProfileId === "string" ? descriptor.providerProfileId : null,
    ...(evidence !== undefined ? { providerEvidence: evidence } : {}),
    outcomeVariant: outcome.variant ?? null,
    disposition: outcome.disposition,
    outcomeDigest: valueDigest(outcome.value),
    ...timingFields(timing),
    logicalOrder: runtime.testimony.order++
  }));
}

function recordEdgeTestimony(runtime, route, admissionDisposition = "admitted", timing) {
  runtime.testimony.edges.push(Object.freeze({
    testimonyType: "edge-execution-testimony.v1",
    edgeId: "route:" + route.fromCellId + "->" + route.toCellId,
    sourceCellId: route.fromCellId,
    destinationCellId: route.toCellId,
    ...(typeof route.edgeKind === "string" ? { edgeKind: route.edgeKind } : {}),
    ...(typeof route.groupId === "string" ? { groupId: route.groupId } : {}),
    ...(typeof route.joinSlotId === "string" ? { joinSlotId: route.joinSlotId } : {}),
    ...(typeof route.selectsVariant === "string" ? { selectsVariant: route.selectsVariant } : {}),
    ...(typeof route.bindingAuthorityId === "string" ? { bindingAuthorityId: route.bindingAuthorityId } : {}),
    admissionDisposition,
    ...timingFields(timing),
    logicalOrder: runtime.testimony.order++
  }));
}

async function runCellOperation(cellId, input, runtime) {
  const descriptor = operationDescriptorByCellId[cellId];
  if (descriptor === undefined) throw new Error("CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '" + cellId + "'.");
  const operate = operationFunctions[descriptor.operationId];
  if (typeof operate !== "function") throw new Error("CAPABILITY_PROJECTION_OPERATION_MISSING: '" + descriptor.operationId + "'.");
  const occurrence = runtime.occurrences.get(cellId) ?? 0;
  const cellExecutionId = runtime.rootExecutionId + ":" + cellId + ":" + occurrence;
  const context = {
    cellId,
    cellExecutionId,
    rootExecutionId: runtime.rootExecutionId,
    rootInput: runtime.rootInput,
    authorityId: descriptor.mechanicId,
    providerProfileId: descriptor.providerProfileId,
    configuration: descriptor.configuration,
    bindingUrl: import.meta.url,
    effectContext: runtime.effectContext,
    readQuery: runtime.options.readQuery,
    databaseRoot: runtime.options.databaseRoot
  };
  let outcome;
  let value;
  try {
    value = await operate(input, context);
  } catch (error) {
    if (descriptor.expression !== undefined) {
      outcome = patternOutcome(input, "VALUE");
    } else {
      outcome = patternOutcome({ code: "CELL_EXECUTION_FAILED", message: error instanceof Error ? error.message : String(error) }, "FAILURE", "failed");
    }
  }
  if (outcome === undefined) {
    if (value === undefined) {
      const expression = descriptor.expression;
      const pathScope = expression && typeof expression === "object" && expression.op === "path" ? (typeof expression.from === "string" ? expression.from : "input") : null;
      if (pathScope === "input" || pathScope === "root") outcome = patternOutcome(false, "FALSE");
      else throw new Error("LEXICAL_BINDING_NOT_AVAILABLE_AT_CELL_ALTITUDE");
    } else {
      outcome = patternOutcome(value, inferVariant(value, descriptor));
    }
  }
  return outcome;
}

async function runAdmittedCell(cellId, input, runtime, timing = sampleTiming()) {
  let outcome;
  if (!admitContract(cellId, input, "inputContractId")) {
    outcome = patternOutcome(input, "INPUT_REJECTED", "rejected");
  } else {
    outcome = await runCellOperation(cellId, input, runtime);
    if (outcome.disposition === "completed" && !admitContract(cellId, outcome.value, "outcomeContractId")) {
      outcome = patternOutcome(outcome.value, "OUTCOME_REJECTED", "rejected");
    }
  }
  recordCellTestimony(cellId, outcome, runtime, timing);
  return outcome;
}

function patternContext(runtime) {
  const context = {
    async step(targetCellId, targetInput) {
      return runAdmittedCell(targetCellId, targetInput, runtime);
    },
    async stepMany(targetCellIds, targetInput) {
      const outcomes = [];
      for (const targetCellId of targetCellIds) outcomes.push(await context.step(targetCellId, targetInput));
      return outcomes;
    },
    cancelled: () => runtime.options.signal?.aborted === true
  };
  return context;
}

async function runCellDescent(pattern, input, runtime) {
  const entryCellIds = pattern.decomposition && Array.isArray(pattern.decomposition.entryCellIds) ? pattern.decomposition.entryCellIds : [];
  const exitCellIds = pattern.decomposition && Array.isArray(pattern.decomposition.exitCellIds) ? pattern.decomposition.exitCellIds : [];
  let outcome = patternOutcome(input);
  for (const entryCellId of entryCellIds) {
    outcome = await runAdmittedCell(descentCellId(entryCellId), outcome.value, runtime);
    if (outcome.disposition !== "completed") return outcome;
  }
  for (const exitCellId of exitCellIds) {
    outcome = await runAdmittedCell(descentCellId(exitCellId), outcome.value, runtime);
    if (outcome.disposition !== "completed") return outcome;
  }
  return outcome;
}

async function stepCell(cellId, input, runtime, options = {}) {
  const timing = sampleTiming();
  if (!admitContract(cellId, input, "inputContractId")) {
    const rejected = patternOutcome(input, "INPUT_REJECTED", "rejected");
    recordCellTestimony(cellId, rejected, runtime, timing);
    return rejected;
  }
  let fixture;
  try {
    fixture = fixtureOverride(cellId, input, runtime);
  } catch (error) {
    const failed = patternOutcome({ code: "CELL_EXECUTION_FAILED", message: error instanceof Error ? error.message : String(error) }, "FAILURE", "failed");
    recordCellTestimony(cellId, failed, runtime, timing);
    return failed;
  }
  if (fixture !== undefined) {
    const admitted = fixture.disposition === "completed" && !admitContract(cellId, fixture.value, "outcomeContractId")
      ? patternOutcome(fixture.value, "OUTCOME_REJECTED", "rejected")
      : fixture;
    recordCellTestimony(cellId, admitted, runtime, timing);
    return admitted;
  }
  const pattern = groupedPatternAt(cellId);
  const structural = options.structural === true;
  if (pattern !== undefined && pattern.patternType === "decomposition" &&
      pattern.decomposition && pattern.decomposition.descent === true) {
    let outcome = await runCellDescent(pattern, input, runtime);
    if (outcome.disposition === "completed" && !admitContract(cellId, outcome.value, "outcomeContractId")) {
      outcome = patternOutcome(outcome.value, "OUTCOME_REJECTED", "rejected");
    }
    recordCellTestimony(cellId, outcome, runtime, timing);
    return outcome;
  }
  if (pattern !== undefined && !(structural && STRUCTURAL_PATTERN_TYPES.has(pattern.patternType))) {
    const resolver = patternResolverByType.get(pattern.patternType);
    if (resolver === undefined) throw new Error("EXECUTION_PATTERN_RESOLVER_MISSING: '" + pattern.patternType + "'.");
    const execute = typeof resolver.execute === "function" ? resolver.execute.bind(resolver) : resolver;
    const patternTiming = sampleTiming();
    let outcome = await execute(pattern, input, patternContext(runtime));
    recordPatternTestimony(runtime, pattern, undefined, patternTiming);
    if (outcome.disposition === "completed" && !admitContract(cellId, outcome.value, "outcomeContractId")) {
      outcome = patternOutcome(outcome.value, "OUTCOME_REJECTED", "rejected");
    }
    recordCellTestimony(cellId, outcome, runtime, timing);
    return outcome;
  }
  return runAdmittedCell(cellId, input, runtime, timing);
}

async function projectBindingValue(bindingAuthorityId, value, runtime) {
  const authority = bindingAuthorityById.get(bindingAuthorityId);
  if (authority === undefined) throw new Error("EDGE_BINDING_AUTHORITY_MISSING: '" + bindingAuthorityId + "'.");
  if (!authority.binding || typeof authority.binding !== "object") throw new Error("EDGE_BINDING_REALIZATION_MISSING: '" + bindingAuthorityId + "'.");
  const projector = bindingProjectorByAuthorityId[bindingAuthorityId];
  if (typeof projector !== "function") throw new Error("EDGE_BINDING_PROJECTOR_MISSING: '" + bindingAuthorityId + "'.");
  return projector(value, {
    bindingAuthorityId,
    rootInput: runtime.rootInput,
    rootExecutionId: runtime.rootExecutionId,
    effectContext: runtime.effectContext,
    bindingUrl: import.meta.url,
    readQuery: runtime.options.readQuery,
    databaseRoot: runtime.options.databaseRoot
  });
}

async function pushRoute(walk, route, value) {
  const edgeTiming = sampleTiming();
  let projected = value;
  if (typeof route.bindingAuthorityId === "string") {
    projected = await projectBindingValue(route.bindingAuthorityId, projected, walk.runtime);
  }
  recordEdgeTestimony(walk.runtime, route, "admitted", edgeTiming);
  if (routeKind(route) === "join") {
    await bufferJoin(walk, route, projected);
    return;
  }
  if (walk.cellIds.has(route.toCellId)) walk.pending.push({ cellId: route.toCellId, input: projected });
}

async function bufferJoin(walk, route, value) {
  const joinCellId = route.toCellId;
  const groupId = typeof route.groupId === "string" ? route.groupId : "join:" + joinCellId;
  const key = groupId + "\u0000" + joinCellId;
  const pattern = groupedPatternAt(joinCellId);
  const declaredJoin = pattern && pattern.patternType === "join" && pattern.join ? pattern.join : undefined;
  const policy = declaredJoin ? declaredJoin.policy : "all-required";
  const requiredSlotIds = declaredJoin ? declaredJoin.requiredSlotIds : undefined;
  const buffer = walk.joinBuffers.get(key) ?? new Map();
  const slotId = typeof route.joinSlotId === "string" && route.joinSlotId.length > 0 ? route.joinSlotId : String(buffer.size);
  if (!buffer.has(slotId)) buffer.set(slotId, { slotId, cellId: route.fromCellId, value });
  walk.joinBuffers.set(key, buffer);
  const ready = policy === "first-admitted"
    ? !walk.completedFirstJoins.has(key)
    : Array.isArray(requiredSlotIds) && requiredSlotIds.length > 0
      ? requiredSlotIds.every((requiredSlotId) => buffer.has(requiredSlotId))
      : true;
  if (!ready) return;
  walk.joinBuffers.delete(key);
  if (policy === "first-admitted") walk.completedFirstJoins.add(key);
  await runJoin(walk, joinCellId, buffer, policy, requiredSlotIds);
}

async function runJoin(walk, joinCellId, buffer, policy, requiredSlotIds) {
  const entries = [...buffer.values()].sort((left, right) => left.slotId.localeCompare(right.slotId));
  const resolver = patternResolverByType.get("join");
  if (resolver === undefined) throw new Error("EXECUTION_PATTERN_RESOLVER_MISSING: 'join'.");
  const instance = {
    patternId: semanticId("join:" + joinCellId),
    patternType: "join",
    participantCellIds: [...entries.map((entry) => entry.cellId), joinCellId],
    inputContractId: "",
    outputContractId: "",
    decisions: [],
    invariants: [],
    dataRefs: [],
    join: {
      policy,
      requiredSlotIds: entries.map((entry) => entry.slotId),
      joinCellId
    }
  };
  const context = {
    async step(targetCellId, targetInput) {
      if (targetCellId === joinCellId) return stepCell(joinCellId, targetInput, walk.runtime, { structural: true });
      const entry = entries.find((candidate) => candidate.cellId === targetCellId);
      if (entry === undefined) throw new Error("JOIN_LEG_UNAVAILABLE: '" + targetCellId + "'.");
      return patternOutcome(entry.value, "SUFFICIENT", "completed");
    },
    async stepMany(targetCellIds, targetInput) {
      const outcomes = [];
      for (const targetCellId of targetCellIds) outcomes.push(await context.step(targetCellId, targetInput));
      return outcomes;
    },
    cancelled: () => walk.runtime.options.signal?.aborted === true
  };
  const execute = typeof resolver.execute === "function" ? resolver.execute.bind(resolver) : resolver;
  const joinTiming = sampleTiming();
  const resolved = await execute(instance, Object.fromEntries(entries.map((entry) => [entry.slotId, entry.value])), context);
  recordPatternTestimony(walk.runtime, instance, instance.join.joinCellId, joinTiming);
  walk.final = resolved;
  await routeOutcome(walk, joinCellId, resolved);
}

async function runBroadcast(walk, cellId, outcome, groupId, members) {
  const resolver = patternResolverByType.get("broadcast");
  if (resolver === undefined) {
    for (const route of members) await pushRoute(walk, route, outcome.value);
    return;
  }
  const instance = {
    patternId: semanticId(groupId ?? ("broadcast:" + cellId)),
    patternType: "broadcast",
    participantCellIds: members.map((route) => route.toCellId),
    inputContractId: "",
    outputContractId: "",
    decisions: [],
    invariants: [],
    dataRefs: [],
    ...(groupId ? { groupId } : {})
  };
  const memberByTarget = new Map(members.map((route) => [route.toCellId, route]));
  const context = {
    async step(targetCellId, targetInput) {
      const route = memberByTarget.get(targetCellId);
      if (route === undefined) return stepCell(targetCellId, targetInput, walk.runtime, { structural: true });
      const edgeTiming = sampleTiming();
      let value = targetInput;
      if (typeof route.bindingAuthorityId === "string") {
        value = await projectBindingValue(route.bindingAuthorityId, value, walk.runtime);
      }
      recordEdgeTestimony(walk.runtime, route, "admitted", edgeTiming);
      const legOutcome = await stepCell(targetCellId, value, walk.runtime, { structural: true });
      walk.final = legOutcome;
      await routeOutcome(walk, targetCellId, legOutcome);
      return legOutcome;
    },
    async stepMany(targetCellIds, targetInput) {
      const outcomes = [];
      for (const targetCellId of targetCellIds) outcomes.push(await context.step(targetCellId, targetInput));
      return outcomes;
    },
    cancelled: () => walk.runtime.options.signal?.aborted === true
  };
  const execute = typeof resolver.execute === "function" ? resolver.execute.bind(resolver) : resolver;
  const broadcastTiming = sampleTiming();
  const resolved = await execute(instance, outcome.value, context);
  recordPatternTestimony(walk.runtime, instance, groupId, broadcastTiming);
  return resolved;
}

async function runDispositionResolver(walk, cellId, outcome, patternType) {
  const resolver = patternResolverByType.get(patternType);
  if (resolver === undefined) return outcome;
  const instance = {
    patternId: semanticId(patternType + ":" + cellId),
    patternType,
    participantCellIds: [cellId],
    inputContractId: "",
    outputContractId: "",
    decisions: [],
    invariants: [],
    dataRefs: []
  };
  const execute = typeof resolver.execute === "function" ? resolver.execute.bind(resolver) : resolver;
  const dispositionTiming = sampleTiming();
  const resolved = await execute(instance, outcome, patternContext(walk.runtime));
  recordPatternTestimony(walk.runtime, instance, undefined, dispositionTiming);
  walk.final = resolved;
  return resolved;
}

async function routeOutcome(walk, cellId, initialOutcome) {
  let outcome = initialOutcome;
  let candidates = candidateRoutes(walk.routesByFrom.get(cellId) ?? [], outcome);
  if ((outcome.disposition === "failed" || outcome.disposition === "rejected") &&
      candidates.some((route) => routeKind(route) === "failure")) {
    outcome = await runDispositionResolver(walk, cellId, outcome, "failure");
    candidates = candidateRoutes(walk.routesByFrom.get(cellId) ?? [], outcome);
  } else if (outcome.disposition === "cancelled" && candidates.some((route) => routeKind(route) === "cancellation")) {
    outcome = await runDispositionResolver(walk, cellId, outcome, "cancellation");
    candidates = candidateRoutes(walk.routesByFrom.get(cellId) ?? [], outcome);
  }
  const selectionCandidates = candidates.filter((route) => routeKind(route) === "selection" && typeof route.groupId === "string");
  if (selectionCandidates.length > 0) {
    const matched = selectionCandidates.filter((route) => route.selectsVariant === outcome.variant);
    const fallback = matched.length === 0 ? selectionDefault(cellId, selectionCandidates) : undefined;
    if (matched.length > 0) candidates = matched;
    else if (fallback !== undefined) candidates = [fallback];
    else candidates = candidates.filter((route) => routeKind(route) !== "selection");
  }
  const groups = new Map();
  const plain = [];
  for (const route of candidates) {
    if (typeof route.groupId === "string" && route.groupId.length > 0) {
      const members = groups.get(route.groupId) ?? [];
      members.push(route);
      groups.set(route.groupId, members);
    } else {
      plain.push(route);
    }
  }
  for (const route of plain) await pushRoute(walk, route, outcome.value);
  for (const [groupId, members] of groups) {
    const kind = routeKind(members[0]);
    if (kind === "broadcast") {
      await runBroadcast(walk, cellId, outcome, groupId, members);
      continue;
    }
    for (const route of members) await pushRoute(walk, route, outcome.value);
  }
}

async function runProjection(projection, input, runtime) {
  const routes = Array.isArray(projection.routes) ? projection.routes : [];
  const walk = {
    runtime,
    routesByFrom: routeIndex(routes),
    cellIds: new Set((projection.cells ?? []).map((cell) => cell.cellId)),
    joinBuffers: new Map(),
    completedFirstJoins: new Set(),
    pending: [{ cellId: projection.rootCellId, input }],
    final: patternOutcome(input)
  };
  let visited = 0;
  while (walk.pending.length > 0) {
    visited += 1;
    if (visited > STEP_BOUND) throw new Error("CAPABILITY_CARRIER_STEP_BOUND_EXCEEDED");
    const token = walk.pending.shift();
    const outcome = await stepCell(token.cellId, token.input, runtime, { structural: true });
    walk.final = outcome;
    await routeOutcome(walk, token.cellId, outcome);
  }
  return walk.final;
}

function scenarioRouteTarget(route) {
  if (route === null || typeof route !== "object" || Array.isArray(route)) return undefined;
  if (route.semanticProgress === "terminating") return undefined;
  if (typeof route.targetScenarioId === "string" && route.targetScenarioId.length > 0) return route.targetScenarioId;
  const toCellId = typeof route.toCellId === "string" ? route.toCellId : "";
  if (toCellId.startsWith(SCENARIO_CELL_PREFIX)) return semanticId(toCellId.slice(SCENARIO_CELL_PREFIX.length));
  return undefined;
}

function selectedScenarioRoutes(routes, outcome) {
  const candidates = candidateRoutes(routes ?? [], outcome);
  const selectionCandidates = candidates.filter((route) => routeKind(route) === "selection");
  if (selectionCandidates.length === 0) return candidates;
  const matched = selectionCandidates.filter((route) => route.selectsVariant === outcome.variant);
  if (matched.length > 0) return matched;
  return [];
}

function scenarioExecutionStart(scenarioCells, scenarioById) {
  const incoming = new Set();
  for (const scenario of scenarioCells) {
    for (const route of scenario.routes ?? []) {
      const target = scenarioRouteTarget(route);
      if (target !== undefined) incoming.add(target);
    }
  }
  if (typeof rootScenarioId === "string" && scenarioById.has(rootScenarioId)) return rootScenarioId;
  const ordered = [...scenarioCells].sort((left, right) =>
    ((Number(left.sequence) || 0) - (Number(right.sequence) || 0)) ||
    compareText(String(left.scenarioId), String(right.scenarioId)));
  const root = ordered.find((scenario) => !incoming.has(scenario.scenarioId));
  return (root ?? ordered[0]).scenarioId;
}

function verifyObservedCarrier(graphExecution) {
  const findings = [];
  const cellTestimony = Array.isArray(graphExecution.cellTestimony) ? graphExecution.cellTestimony : [];
  const edgeTestimony = Array.isArray(graphExecution.edgeTestimony) ? graphExecution.edgeTestimony : [];
  for (const cell of cellTestimony) {
    if (!carrierCellIds.has(cell.cellId)) findings.push({ code: "UNEXPECTED_CELL_EXECUTED", subjectId: String(cell.cellId), message: "Observed cell has no carrier address." });
    if (cell.providerProfileId === null || cell.providerProfileId === undefined) findings.push({ code: "PROVIDER_TESTIMONY_GAP", subjectId: String(cell.cellExecutionId ?? cell.cellId), message: "Observed cell omitted provider identity." });
  }
  for (const edge of edgeTestimony) {
    if (!carrierRouteKeys.has(edge.edgeId)) findings.push({ code: "UNEXPECTED_EDGE_TRAVERSED", subjectId: String(edge.edgeId), message: "Observed route has no carrier address." });
  }
  return findings;
}

function observedPathDigest(testimony) {
  return "sha256:" + crypto.createHash("sha256").update(JSON.stringify({
    cells: testimony.cells.map((cell) => ({ cellId: cell.cellId, cellExecutionId: cell.cellExecutionId })),
    edges: testimony.edges.map((edge) => edge.edgeId)
  })).digest("hex");
}

export async function executeCapability(input, options = {}) {
  const effectContext = options.effectContext ?? createGovernedEffectContext();
  const rootExecutionId = typeof options.rootExecutionId === "string" ? options.rootExecutionId : "execution:" + carrier.capabilityId;
  const runtime = {
    options,
    effectContext,
    rootInput: input,
    rootExecutionId,
    fixtureOccurrence: new Map(),
    occurrences: new Map(),
    testimony: { cells: [], edges: [], patterns: [], order: 0 }
  };
  const scenarioCells = Array.isArray(carrier.scenarioCells) ? carrier.scenarioCells : [];
  if (scenarioCells.length === 0) throw new Error("CAPABILITY_CARRIER_HAS_NO_SCENARIOS");
  const scenarioById = new Map(scenarioCells.map((scenario) => [scenario.scenarioId, scenario]));
  const projectionByScenarioId = new Map((carrier.eventExecutionProjections ?? [])
    .map((projection) => [projection.parentScenarioId, projection]));
  const executions = [];
  const scenarioOccurrences = new Map();
  const queue = [{ scenarioId: scenarioExecutionStart(scenarioCells, scenarioById), input }];
  let final = null;
  let visited = 0;
  while (queue.length > 0) {
    visited += 1;
    if (visited > STEP_BOUND) throw new Error("CAPABILITY_CARRIER_STEP_BOUND_EXCEEDED");
    const token = queue.shift();
    const scenarioId = String(token.scenarioId);
    const scenario = scenarioById.get(scenarioId);
    const projection = projectionByScenarioId.get(scenarioId);
    if (scenario === undefined || projection === undefined) {
      throw new Error("CAPABILITY_CARRIER_PROJECTION_MISSING: '" + scenarioId + "'.");
    }
    const descriptor = scenarioByScenarioId[scenarioId];
    let result;
    if (!admitScenarioContract(descriptor, token.input, "inputContractId")) {
      result = patternOutcome(token.input, "INPUT_REJECTED", "rejected");
    } else {
      result = await runProjection(projection, token.input, runtime);
      if (result.disposition === "completed") {
        result = patternOutcome(result.value, inferVariant(result.value, descriptor), "completed");
        if (!admitScenarioContract(descriptor, result.value, "outcomeContractId")) {
          result = patternOutcome(result.value, "OUTCOME_REJECTED", "rejected");
        }
      }
    }
    const occurrence = scenarioOccurrences.get(scenarioId) ?? 0;
    scenarioOccurrences.set(scenarioId, occurrence + 1);
    executions.push({
      executionId: rootExecutionId + ":" + scenarioId + (occurrence > 0 ? ":" + occurrence : ""),
      rootExecutionId,
      parentExecutionId: null,
      scenarioId,
      disposition: result.disposition,
      outcome: null
    });
    final = result;
    let routed = 0;
    for (const route of selectedScenarioRoutes(scenario.routes, result)) {
      const targetScenarioId = scenarioRouteTarget(route);
      const fromCellId = typeof route.fromCellId === "string" ? route.fromCellId : SCENARIO_CELL_PREFIX + scenarioId;
      const toCellId = typeof route.toCellId === "string"
        ? route.toCellId
        : targetScenarioId !== undefined ? SCENARIO_CELL_PREFIX + targetScenarioId : undefined;
      if (toCellId !== undefined) {
        const edgeTiming = sampleTiming();
        recordEdgeTestimony(runtime, { ...route, fromCellId, toCellId }, "admitted", edgeTiming);
      }
      if (targetScenarioId === undefined) continue;
      if (!scenarioById.has(targetScenarioId)) {
        throw new Error("CAPABILITY_CARRIER_PROJECTION_MISSING: '" + targetScenarioId + "'.");
      }
      const projected = typeof route.bindingAuthorityId === "string"
        ? await projectBindingValue(route.bindingAuthorityId, result.value, runtime)
        : result.value;
      queue.push({ scenarioId: targetScenarioId, input: projected });
      routed += 1;
    }
    if (routed === 0) break;
  }
  if (final === null) throw new Error("CAPABILITY_CARRIER_NO_TERMINAL_OUTCOME");
  const graphExecution = Object.freeze({
    disposition: final === null ? "failed" : final.disposition,
    outcome: final === null ? null : final.value,
    outcomeVariant: final === null ? "SUCCESS" : final.variant,
    cellTestimony: Object.freeze([...runtime.testimony.cells]),
    edgeTestimony: Object.freeze([...runtime.testimony.edges]),
    resolverTestimony: Object.freeze([...runtime.testimony.patterns]),
    observedPathDigest: observedPathDigest(runtime.testimony)
  });
  return {
    disposition: graphExecution.disposition === "completed" ? "terminated" : graphExecution.disposition,
    outcome: graphExecution.outcome,
    outcomeVariant: graphExecution.outcomeVariant,
    executions,
    observations: [],
    graphExecution
  };
}

export async function runFixture(fixtureId, options = {}) {
  const fixture = (fixtures.fixtures ?? []).find((candidate) => candidate.fixtureId === fixtureId);
  if (fixture === undefined) throw new Error("UNKNOWN_PROJECTED_FIXTURE: '" + fixtureId + "'.");
  const graphOutcomeCatalog = { ...(fixtures.graphOutcomeCatalog ?? {}), ...(fixture.graphOutcomeCatalog ?? {}) };
  return executeCapability(resolveFixtureGraphValue(fixture.input, graphOutcomeCatalog), {
    ...options,
    portOutcomes: { ...(fixtures.portOutcomes ?? {}), ...(fixture.portOutcomes ?? {}) },
    graphOutcomes: fixture.graphOutcomes,
    graphOutcomeCatalog
  });
}

export function conformance(observedExecution = null) {
  const findings = observedExecution && observedExecution.graphExecution
    ? verifyObservedCarrier(observedExecution.graphExecution)
    : [{ code: "EXECUTION_NOT_OBSERVED" }];
  findings.sort((left, right) => (left.code < right.code ? -1 : left.code > right.code ? 1 : 0));
  const closures = Object.fromEntries(conformanceClosures.map((closureId) => [closureId, {
    closureId,
    disposition: findings.length === 0 ? "PASS" : "FAIL",
    findings
  }]));
  return {
    queryId: "semantic-execution-graph-conformance",
    capabilityId,
    closures,
    platformMechanics: { disposition: "RESOLVED", resolutions: [] },
    executableOrigin: "PROJECTED_ONLY",
    admissionDisposition: findings.length === 0 ? "ADMITTED" : "REJECTED",
    findings
  };
}

export async function cli(argv = process.argv.slice(2)) {
  const encodedInput = argv[0] ?? (!process.stdin.isTTY ? fs.readFileSync(0, "utf8").trim() : "");
  if (!encodedInput) throw new Error("Expected canonical JSON input as one argument or on stdin.");
  if (encodedInput.startsWith("--fixture=")) {
    const fixtureId = encodedInput.slice("--fixture=".length);
    const result = await runFixture(fixtureId);
    process.stdout.write(JSON.stringify(result) + "\n");
    const fixture = (fixtures.fixtures ?? []).find((candidate) => candidate.fixtureId === fixtureId);
    process.exitCode = fixture && result.disposition === fixture.expected.disposition ? 0 : 1;
    return result;
  }
  let parsed;
  try { parsed = JSON.parse(encodedInput); }
  catch (error) {
    if (encodedInput.startsWith("{") || encodedInput.startsWith("[") || encodedInput.startsWith("\"")) throw error;
    parsed = encodedInput;
  }
  const result = await executeCapability(parsed);
  process.stdout.write(JSON.stringify(result) + "\n");
  process.exitCode = result.disposition !== "terminated" ? 1
    : result.outcome && result.outcome.interfaceExitDisposition === "NONZERO" ? 1 : 0;
  return result;
}

export { valueAt };
`;
    if (options.codegenPatterns.length === 0) return body;
    return this.spliceCodegenPatterns(body, options.codegenPatterns);
  }

  private spliceCodegenPatterns(body: string, patterns: readonly ExecutionPattern[]): string {
    const entries = patterns
      .map((pattern) => `  ${JSON.stringify(pattern.patternId)}: ${this.emitCodegenPattern(pattern)},`)
      .join("\n");
    const codegenBlock = [
      "const codegenPatternById = new Map(Object.entries({",
      entries,
      "}));",
      "",
      "function codegenResolver(pattern) {",
      "  const codegen = codegenPatternById.get(pattern.patternId);",
      "  if (codegen === undefined) throw new Error(\"EXECUTION_PATTERN_CODEGEN_MISSING: '\" + pattern.patternId + \"'.\");",
      "  const cellIds = [...(pattern.participantCellIds ?? [])];",
      "  for (const decision of pattern.decisions ?? []) {",
      "    if (typeof decision.field === \"string\" && !cellIds.includes(decision.field)) cellIds.push(decision.field);",
      "  }",
      "  return {",
      "    async execute(instance, input, context) {",
      "      const operations = {};",
      "      for (const cellId of cellIds) operations[cellId] = (value) => context.step(cellId, value);",
      "      return codegen(input, operations, context.cancelled);",
      "    }",
      "  };",
      "}",
      "",
      "function patternResolverFor(pattern) {",
      "  if (pattern !== undefined && pattern.mode === \"codegen\") return codegenResolver(pattern);",
      "  return patternResolverByType.get(pattern.patternType);",
      "}"
    ].join("\n");
    const insertionAnchor = "]);\n\nfunction loadWorkspaceFixtures() {";
    const resolverLookup = "const resolver = patternResolverByType.get(pattern.patternType);";
    if (!body.includes(insertionAnchor) || !body.includes(resolverLookup)) {
      throw new Error("CAPABILITY_EXECUTION_EMITTER_CODEGEN_ANCHOR_MISSING");
    }
    return body
      .replace(insertionAnchor, `]);\n\n${codegenBlock}\n\nfunction loadWorkspaceFixtures() {`)
      .replace(resolverLookup, "const resolver = patternResolverFor(pattern);");
  }

  private codegenOutcomeLines(): readonly string[] {
    return [
      "  const patternOutcome = (value, variant, disposition = \"completed\", routes = []) => ({",
      "    value,",
      "    ...(variant === undefined ? {} : { variant }),",
      "    disposition,",
      "    routes: [...routes]",
      "  });"
    ];
  }

  private codegenNodeBranchLines(participants: readonly string[], decision: ExecutionPatternDecision,
      reference: (cellId: string) => string): readonly string[] {
    const field = decision.field;
    return [
      `      branchField = ${JSON.stringify(field)};`,
      participants.includes(field)
        ? `      branch = await ${reference(field)}(routed.value);`
        : "      branch = routed;"
    ];
  }

  private emitCodegenPattern(pattern: ExecutionPattern): string {
    const reference = (cellId: string): string => `operations[${JSON.stringify(cellId)}]`;
    if (pattern.patternType === "sequence") {
      const lines = [
        "async function (input, operations, cancelled) {",
        ...this.codegenOutcomeLines(),
        "  let current = input;",
        "  let outcome = patternOutcome(input);"
      ];
      for (const cellId of pattern.participantCellIds) {
        lines.push(
          `  outcome = await ${reference(cellId)}(current);`,
          "  if (outcome.disposition !== \"completed\") return outcome;",
          "  current = outcome.value;"
        );
      }
      lines.push("  return outcome;", "}");
      return lines.join("\n");
    }
    if (pattern.patternType === "selection") {
      const participants = pattern.participantCellIds;
      if (participants.length === 0) throw new Error(`SELECTION_BRANCH_UNMATCHED: '${pattern.patternId}'.`);
      const decisions = pattern.decisions;
      const lines = [
        "async function (input, operations, cancelled) {",
        ...this.codegenOutcomeLines(),
        `  const routed = await ${reference(participants[0]!)}(input);`,
        "  if (routed.disposition !== \"completed\") return routed;",
        "  let branch;",
        "  let branchField;",
        "  switch (routed.variant) {"
      ];
      const claimed = new Set<string>();
      for (const decision of decisions) {
        const values = Array.isArray(decision.values) ? decision.values : [];
        const unclaimed = values.filter((value) => !claimed.has(JSON.stringify(value)));
        if (unclaimed.length === 0) continue;
        for (const value of unclaimed) claimed.add(JSON.stringify(value));
        for (const value of unclaimed) {
          lines.push(`    case ${JSON.stringify(value)}:`);
          lines.push(...this.codegenNodeBranchLines(participants, decision, reference));
          lines.push("      break;");
        }
      }
      const defaultDecisionId = pattern.selection?.defaultDecisionId;
      const defaultDecision = typeof defaultDecisionId === "string"
        ? decisions.find((decision) => decision.field === defaultDecisionId)
        : decisions.find((decision) => decision.default === true);
      lines.push("    default:");
      if (defaultDecision === undefined) {
        lines.push(`      throw new Error(${JSON.stringify(`SELECTION_BRANCH_UNMATCHED: '${pattern.patternId}'.`)});`);
      } else {
        lines.push(...this.codegenNodeBranchLines(participants, defaultDecision, reference));
        lines.push("      break;");
      }
      lines.push(
        "  }",
        "  return patternOutcome(branch.value, branch.variant, branch.disposition, [branchField, ...(branch.routes ?? [])]);",
        "}"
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
      const participantOperations = pattern.participantCellIds.map((cellId) => reference(cellId));
      const lines = [
        "async function (input, operations, cancelled) {",
        ...this.codegenOutcomeLines(),
        "  const normalizeVariant = (value) => {",
        "    if (typeof value !== \"string\") return value;",
        "    const normalized = value.toLowerCase()",
        "      .replace(/[^a-z0-9._:-]+/g, \".\")",
        "      .replace(/^[._:-]+/, \"\")",
        "      .replace(/[._:-]+$/, \"\");",
        "    return normalized.length > 0 ? normalized : undefined;",
        "  };",
        `  const participantOperations = [${participantOperations.join(", ")}];`,
        "  const stepThrough = async (start) => {",
        "    let value = start;",
        "    let result = patternOutcome(start);",
        "    for (const operation of participantOperations) {",
        "      result = await operation(value);",
        "      if (result.disposition !== \"completed\") return result;",
        "      value = result.value;",
        "    }",
        "    return result;",
        "  };",
        `  const continuations = new Set(${JSON.stringify(continuations)});`,
        `  const stopVariant = ${JSON.stringify(recurrence.stopVariant)};`,
        `  const maximumIterations = ${recurrence.maximumIterations};`,
        `  const cancellationPolicy = ${JSON.stringify(recurrence.cancellationPolicy)};`,
        "  let current = input;",
        "  for (let iterations = 0; ; iterations += 1) {",
        "    if (typeof cancelled === \"function\" && cancelled() === true) {",
        "      if (cancellationPolicy === \"complete-current\") {",
        "        const completed = await stepThrough(current);",
        "        return patternOutcome(completed.value, \"CANCELLED\", \"cancelled\");",
        "      }",
        "      return patternOutcome(current, \"CANCELLED\", \"cancelled\");",
        "    }",
        "    const outcome = await stepThrough(current);",
        "    const variant = normalizeVariant(outcome.variant);",
        "    if (outcome.disposition !== \"completed\" || variant === stopVariant) return outcome;",
        "    if (!continuations.has(variant)) return outcome;",
        "    if (iterations >= maximumIterations) {",
        `      throw new Error(${JSON.stringify(`RECURRENCE_BOUND_EXCEEDED: '${pattern.patternId}'.`)});`,
        "    }",
        "    current = outcome.value;",
        "  }",
        "}"
      ];
      return lines.join("\n");
    }
    throw new Error(`CAPABILITY_PROJECTION_PATTERN_CODEGEN_UNRESOLVED: '${pattern.patternType}'`);
  }

  private renderRuntime(): string {
    return [
      "// GENERATED CAPABILITY RUNTIME. Do not hand-edit.",
      "export {",
      "  capabilityId,",
      "  cli,",
      "  conformance,",
      "  executeCapability,",
      "  fixtureIds,",
      "  fixtures,",
      "  runFixture,",
      "  valueAt",
      "} from \"./capability-execution.generated.mjs\";",
      "import { cli, conformance, executeCapability } from \"./capability-execution.generated.mjs\";",
      "export default Object.freeze({ executeCapability, conformance, cli });",
      ""
    ].join("\n");
  }

  private renderQuery(): string {
    return [
      "// GENERATED CAPABILITY CONFORMANCE QUERY. Do not hand-edit.",
      "export { conformance as queryConformance } from \"./capability-execution.generated.mjs\";",
      ""
    ].join("\n");
  }

  private renderProjectedTest(): string {
    return [
      "// GENERATED CAPABILITY PROJECTED TEST. Do not hand-edit.",
      "import test from \"node:test\";",
      "import assert from \"node:assert/strict\";",
      "import { conformance, fixtureIds, fixtures, runFixture, valueAt } from \"./capability-runtime.generated.mjs\";",
      "",
      "test(\"projected conformance requires observed execution\", () => {",
      "  const result = conformance();",
      "  assert.equal(result.admissionDisposition, \"REJECTED\");",
      "  assert.ok(result.findings.some((item) => item.code === \"EXECUTION_NOT_OBSERVED\"));",
      "});",
      "",
      "for (const fixtureId of fixtureIds) {",
      "  const fixture = (fixtures.fixtures ?? []).find((candidate) => candidate.fixtureId === fixtureId);",
      "  test(\"projected consumer circuit: \" + fixtureId, async () => {",
      "    const result = await runFixture(fixtureId);",
      "    assert.equal(result.disposition, fixture.expected.disposition, JSON.stringify(result.outcome ?? null));",
      "    if (fixture.expected.outcomeVariant) assert.equal(result.graphExecution.outcomeVariant, fixture.expected.outcomeVariant);",
      "    assert.deepEqual(result.executions.map((item) => item.scenarioId), fixture.expected.scenarioSequence);",
      "    for (const expectation of fixture.expected.outcomeAssertions ?? []) {",
      "      const actual = valueAt(result.outcome, expectation.path);",
      "      if (expectation.operator === \"equals\") assert.deepEqual(actual, expectation.value);",
      "      else if (expectation.operator === \"contains\") assert.ok(actual.includes(expectation.value));",
      "      else if (expectation.operator === \"not-contains\") assert.ok(!actual.includes(expectation.value));",
      "    }",
      "    const evaluated = conformance(result);",
      "    assert.equal(evaluated.admissionDisposition, \"ADMITTED\", JSON.stringify(evaluated.findings));",
      "  });",
      "}",
      ""
    ].join("\n");
  }

  private renderCli(): string {
    return [
      "#!/usr/bin/env node",
      "// GENERATED CAPABILITY CLI. Do not hand-edit.",
      "import { cli } from \"./capability-runtime.generated.mjs\";",
      "await cli();",
      ""
    ].join("\n");
  }
}
