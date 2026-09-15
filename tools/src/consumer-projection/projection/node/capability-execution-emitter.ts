import path from "node:path";
import { pathToFileURL } from "node:url";
import type { ConsumerExecutionEmbodimentPlanV3, ExecutionCell } from "@sda/semantic-execution-graph-resolver";
import { sha256 } from "../../../primitives/sha256.js";
import type { ConsumerProjectionPlanFile } from "../../model/consumer-projection-plan.js";
import type { ConsumerInterfaceAuthority, JsonRecord } from "../../model/consumer-workspace-facts.js";
import type { CompiledOperation, PatternRegistration } from "../../../projection/model/execution-pattern.js";
import { emitExpression, expressionPrelude } from "../expression-emitter.js";
import type { MechanicRegistry } from "../mechanic-registry.js";
import { bindCapabilityExecution } from "../pattern-binder.js";

export interface CapabilityExecutionEmitterInput {
  readonly repositoryRoot: string;
  readonly workspaceRoot: string;
  readonly plan: ConsumerExecutionEmbodimentPlanV3;
  readonly registry: MechanicRegistry;
  readonly fixtures: JsonRecord;
  readonly interfaceAuthority: ConsumerInterfaceAuthority;
  readonly sourcePointers: readonly string[];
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
  readonly outcomeVariants: readonly string[];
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
    const bound = bindCapabilityExecution(graph as unknown as JsonRecord, { target: "node" });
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

    const authorityPointers = uniqueSorted([
      ...(graph.authority.sourceRefs ?? []),
      ...input.sourcePointers
    ]);
    const sourcePointerFallback = authorityPointers.length > 0 ? authorityPointers : [`capability:${plan.capabilityId}`];
    const executionPointers = uniqueSorted([
      ...authorityPointers,
      ...Object.values(plan.sourceMap).flat()
    ]);

    const carrierDocument = json(bound.carrier);
    const patternDocument = json(bound.patternCatalog);
    const operationsDocument = json({
      documentType: "capability-execution-operations.v1",
      capabilityId: bound.carrier && typeof bound.carrier === "object" && "capabilityId" in bound.carrier
        ? (bound.carrier as JsonRecord).capabilityId
        : plan.capabilityId,
      operations: descriptors,
      scenarios,
      conformanceClosures: [...(plan.conformanceClosures ?? [])]
    });

    const operationsModule = this.renderOperationsModule({
      descriptors,
      nativePrimitivesReference: moduleReference(`${registry.providerModuleRoot}/native-mechanic-primitives.mjs`)
    });
    const body = this.renderExecutionBody({
      registry,
      moduleReference,
      patternResolvers: registry.executionPatternRegistrations,
      nativePrimitivesReference: moduleReference(`${registry.providerModuleRoot}/native-mechanic-primitives.mjs`)
    });
    const runtime = this.renderRuntime();
    const query = this.renderQuery();
    const test = this.renderProjectedTest();
    const files: ConsumerProjectionPlanFile[] = [
      entry("node/capability-carrier.json", carrierDocument, executionPointers),
      entry("node/execution-operations.json", operationsDocument, executionPointers),
      entry("node/execution-patterns.json", patternDocument, executionPointers),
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
        outcomeVariants: Object.freeze([...(graphScenarioCell?.outcome.variants ?? [])])
      });
    }).sort((left, right) => compare(left.scenarioId, right.scenarioId)));
  }

  private renderOperationsModule(options: {
    readonly descriptors: readonly OperationDescriptor[];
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
      "const conformanceClosures = Object.freeze([...(descriptorDocument.conformanceClosures ?? [])]);",
      "",
      "export { conformanceClosures, operationDescriptorByCellId, scenarioByExitCellId, scenarioByScenarioId };",
      ""
    ];
    const implementationNames: string[] = [];
    options.descriptors.forEach((descriptor, index) => {
      const name = `operation${index}`;
      implementationNames.push(name);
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
      ""
    );
    return `${lines.join("\n")}\n`;
  }

  private renderExecutionBody(options: {
    readonly registry: MechanicRegistry;
    readonly moduleReference: (repositoryRelative: string) => string;
    readonly patternResolvers: readonly PatternRegistration[];
    readonly nativePrimitivesReference: string;
  }): string {
    const lines: string[] = [];
    const push = (...values: string[]): void => { lines.push(...values); };
    const resolverImports: { readonly patternType: string; readonly alias: string }[] = [];
    push("// GENERATED CAPABILITY EXECUTION BODY. Do not hand-edit.");
    options.patternResolvers.forEach((resolver, index) => {
      const patternType = resolver.patternType;
      const providerModule = resolver.providerModule;
      const providerExport = resolver.providerExport;
      const alias = `patternResolver${index}`;
      resolverImports.push({ patternType, alias });
      push(`import { ${providerExport} as ${alias} } from ${literal(options.moduleReference(`${options.registry.providerModuleRoot}/${providerModule}`))};`);
    });
    push(
      "import crypto from \"node:crypto\";",
      "import fs from \"node:fs\";",
      `import { createGovernedEffectContext, valueAt } from ${literal(options.nativePrimitivesReference)};`,
      "import {",
      "  conformanceClosures,",
      "  operationDescriptorByCellId,",
      "  operationFunctions,",
      "  scenarioByExitCellId,",
      "  scenarioByScenarioId",
      "} from \"./capability-operations.generated.mjs\";",
      "",
      "const carrier = JSON.parse(fs.readFileSync(new URL(\"./capability-carrier.json\", import.meta.url), \"utf8\"));",
      "const patternCatalog = JSON.parse(fs.readFileSync(new URL(\"./execution-patterns.json\", import.meta.url), \"utf8\"));",
      "const patternResolverByType = new Map([",
      ...resolverImports.map((resolver) => `  [${literal(resolver.patternType)}, ${resolver.alias}],`),
      "]);",
      "",
      "function loadWorkspaceFixtures() {",
      "  try {",
      "    return JSON.parse(fs.readFileSync(new URL(\"../fixtures/fixtures.json\", import.meta.url), \"utf8\"));",
      "  } catch {",
      "    return { fixtureType: \"consumer-capability-fixtures.v1\", fixtures: [] };",
      "  }",
      "}",
      "",
      "export const capabilityId = carrier.capabilityId;",
      "export const fixtures = loadWorkspaceFixtures();",
      "export const fixtureIds = (fixtures.fixtures ?? []).map((fixture) => fixture.fixtureId);",
      "",
      "function semanticId(value) {",
      "  const normalized = String(value)",
      "    .toLowerCase()",
      "    .replace(/[^a-z0-9._:-]+/g, \".\")",
      "    .replace(/^[._:-]+/, \"\")",
      "    .replace(/[._:-]+$/, \"\");",
      "  return (normalized.length > 0 ? normalized : \"value\").slice(0, 200);",
      "}",
      "",
      "function patternOutcome(value, variant, disposition = \"completed\", routes = []) {",
      "  return Object.freeze({",
      "    value,",
      "    ...(variant === undefined ? {} : { variant }),",
      "    disposition,",
      "    routes: Object.freeze([...routes])",
      "  });",
      "}",
      "",
      "function inferVariant(value, descriptor) {",
      "  if (typeof value === \"boolean\") return value ? \"TRUE\" : \"FALSE\";",
      "  const variants = descriptor && Array.isArray(descriptor.outcomeVariants) ? descriptor.outcomeVariants : [];",
      "  if (typeof value === \"string\" && variants.includes(value)) return value;",
      "  if (value !== null && typeof value === \"object\" && !Array.isArray(value)) {",
      "    for (const key of [\"outcomeVariant\", \"variant\", \"route\", \"disposition\", \"status\", \"kind\"]) {",
      "      if (typeof value[key] === \"string\") return value[key];",
      "    }",
      "  }",
      "  return variants.length === 1 ? variants[0] : \"SUCCESS\";",
      "}",
      "",
      "function resolveFixtureGraphValue(value, catalog, stack = []) {",
      "  if (Array.isArray(value)) return value.map((item) => resolveFixtureGraphValue(item, catalog, stack));",
      "  if (!value || typeof value !== \"object\") return value;",
      "  if (Object.keys(value).length === 1 && typeof value.$fixtureRef === \"string\") {",
      "    const reference = value.$fixtureRef;",
      "    if (!Object.hasOwn(catalog, reference)) throw new Error(\"FIXTURE_GRAPH_OUTCOME_REFERENCE_MISSING: '\" + reference + \"'.\");",
      "    if (stack.includes(reference)) throw new Error(\"FIXTURE_GRAPH_OUTCOME_REFERENCE_CYCLE: '\" + [...stack, reference].join(\" -> \") + \"'.\");",
      "    return resolveFixtureGraphValue(catalog[reference], catalog, [...stack, reference]);",
      "  }",
      "  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveFixtureGraphValue(item, catalog, stack)]));",
      "}",
      "",
      "function fixturePortOutput(portId, declared, input) {",
      "  const selected = declared && declared.byCarrierType ? declared.byCarrierType[input && input.carrierType] ?? declared : declared;",
      "  if (!selected || typeof selected !== \"object\" || Array.isArray(selected)) throw new Error(\"FIXTURE_PORT_OUTCOME_INVALID: '\" + portId + \"'.\");",
      "  if (selected.status === \"FAILURE\") throw new Error(selected.error && selected.error.code ? selected.error.code : \"FIXTURE_PORT_FAILURE: '\" + portId + \"'.\");",
      "  if (Object.hasOwn(selected, \"output\")) return structuredClone(selected.output);",
      "  if (!Object.hasOwn(selected, \"status\")) return structuredClone(selected);",
      "  throw new Error(\"FIXTURE_PORT_OUTPUT_MISSING: '\" + portId + \"'.\");",
      "}",
      "",
      "function fixtureOverride(cellId, input, runtime) {",
      "  const scenarioMeta = scenarioByExitCellId[cellId];",
      "  const scenarioId = scenarioMeta && typeof scenarioMeta.scenarioId === \"string\" ? scenarioMeta.scenarioId : undefined;",
      "  const declared = scenarioId !== undefined && runtime.options.graphOutcomes ? runtime.options.graphOutcomes[scenarioId] : undefined;",
      "  if (declared !== undefined) {",
      "    const occurrence = runtime.fixtureOccurrence.get(scenarioId) ?? 0;",
      "    runtime.fixtureOccurrence.set(scenarioId, occurrence + 1);",
      "    const selected = Array.isArray(declared) ? declared[Math.min(occurrence, declared.length - 1)] : declared;",
      "    if (!selected || typeof selected !== \"object\" || Array.isArray(selected)) throw new Error(\"FIXTURE_GRAPH_OUTCOME_INVALID: '\" + scenarioId + \"'.\");",
      "    const catalog = runtime.options.graphOutcomeCatalog ?? {};",
      "    const referencedValue = typeof selected.outcomeRef === \"string\" ? catalog[selected.outcomeRef] : undefined;",
      "    if (typeof selected.outcomeRef === \"string\" && referencedValue === undefined) throw new Error(\"FIXTURE_GRAPH_OUTCOME_REFERENCE_MISSING: '\" + selected.outcomeRef + \"'.\");",
      "    const fallback = input !== null && typeof input === \"object\" && !Array.isArray(input)",
      "      ? { ...structuredClone(input), ...(selected.outcomeVariant ? { outcomeVariant: selected.outcomeVariant } : {}) }",
      "      : input;",
      "    const fixtureValue = resolveFixtureGraphValue(selected.outcomeValue ?? referencedValue ?? fallback, catalog);",
      "    return patternOutcome(fixtureValue, selected.outcomeVariant, selected.disposition ?? \"completed\");",
      "  }",
      "  const descriptor = operationDescriptorByCellId[cellId];",
      "  const configuration = descriptor ? descriptor.configuration : undefined;",
      "  const portId = configuration && configuration.kind === \"invoke-port\" && typeof configuration.portId === \"string\"",
      "    ? configuration.portId",
      "    : descriptor && typeof descriptor.semanticAddress === \"string\" ? descriptor.semanticAddress.split(\"#/\")[0] : undefined;",
      "  const declaredPort = portId !== undefined && runtime.options.portOutcomes ? runtime.options.portOutcomes[portId] : undefined;",
      "  if (declaredPort !== undefined) return patternOutcome(fixturePortOutput(portId, declaredPort, input));",
      "  return undefined;",
      "}",
      "",
      "const GROUP_PATTERN_TYPES = new Set([\"selection\", \"broadcast\", \"join\", \"recurrence\", \"failure\", \"cancellation\", \"decomposition\", \"for-each\"]);",
      "function patternAnchor(pattern) {",
      "  if (pattern.patternType === \"decomposition\") {",
      "    const prefix = \"decomposition:\";",
      "    return typeof pattern.patternId === \"string\" && pattern.patternId.startsWith(prefix) ? pattern.patternId.slice(prefix.length) : undefined;",
      "  }",
      "  if (pattern.patternType === \"for-each\") return pattern.patternId;",
      "  if (pattern.patternType === \"join\" && pattern.join && typeof pattern.join.joinCellId === \"string\") return pattern.join.joinCellId;",
      "  const participants = pattern.participantCellIds;",
      "  return Array.isArray(participants) && participants.length > 0 ? participants[0] : undefined;",
      "}",
      "const groupedPatternByAnchor = new Map();",
      "for (const pattern of patternCatalog.patterns ?? []) {",
      "  if (!GROUP_PATTERN_TYPES.has(pattern.patternType)) continue;",
      "  const anchor = patternAnchor(pattern);",
      "  if (typeof anchor === \"string\" && !groupedPatternByAnchor.has(anchor)) groupedPatternByAnchor.set(anchor, pattern);",
      "}",
      "function groupedPatternAt(cellId) {",
      "  return groupedPatternByAnchor.get(semanticId(cellId));",
      "}",
      "",
      "const carrierCellIds = new Set();",
      "const carrierRouteKeys = new Set();",
      "for (const projection of carrier.eventExecutionProjections ?? []) {",
      "  for (const cell of projection.cells ?? []) carrierCellIds.add(cell.cellId);",
      "  for (const route of projection.routes ?? []) carrierRouteKeys.add(route.fromCellId + \"->\" + route.toCellId);",
      "}",
      "for (const circuit of [...(carrier.mechanicCircuits ?? []), ...(carrier.providerCircuits ?? [])]) {",
      "  for (const cell of circuit.cells ?? []) carrierCellIds.add(cell.cellId);",
      "}",
      "",
      "async function runCellOperation(cellId, input, runtime) {",
      "  const descriptor = operationDescriptorByCellId[cellId];",
      "  if (descriptor === undefined) throw new Error(\"CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '\" + cellId + \"'.\");",
      "  const operate = operationFunctions[descriptor.operationId];",
      "  if (typeof operate !== \"function\") throw new Error(\"CAPABILITY_PROJECTION_OPERATION_MISSING: '\" + descriptor.operationId + \"'.\");",
      "  const occurrence = runtime.occurrences.get(cellId) ?? 0;",
      "  runtime.occurrences.set(cellId, occurrence + 1);",
      "  const cellExecutionId = runtime.rootExecutionId + \":\" + cellId + \":\" + occurrence;",
      "  const context = {",
      "    cellId,",
      "    cellExecutionId,",
      "    rootExecutionId: runtime.rootExecutionId,",
      "    rootInput: runtime.rootInput,",
      "    authorityId: descriptor.mechanicId,",
      "    providerProfileId: descriptor.providerProfileId,",
      "    configuration: descriptor.configuration,",
      "    bindingUrl: import.meta.url,",
      "    effectContext: runtime.effectContext,",
      "    readQuery: runtime.options.readQuery,",
      "    databaseRoot: runtime.options.databaseRoot",
      "  };",
      "  let outcome;",
      "  let value;",
      "  try {",
      "    value = await operate(input, context);",
      "  } catch (error) {",
      "    if (descriptor.expression !== undefined) {",
      "      outcome = patternOutcome(input, \"VALUE\");",
      "    } else {",
      "      outcome = patternOutcome({ code: \"CELL_EXECUTION_FAILED\", message: error instanceof Error ? error.message : String(error) }, \"FAILURE\", \"failed\");",
      "    }",
      "  }",
      "  if (outcome === undefined) {",
      "    if (value === undefined) {",
      "      const expression = descriptor.expression;",
      "      const pathScope = expression && typeof expression === \"object\" && expression.op === \"path\" ? (typeof expression.from === \"string\" ? expression.from : \"input\") : null;",
      "      if (pathScope === \"input\" || pathScope === \"root\") outcome = patternOutcome(false, \"FALSE\");",
      "      else throw new Error(\"LEXICAL_BINDING_NOT_AVAILABLE_AT_CELL_ALTITUDE\");",
      "    } else {",
      "      outcome = patternOutcome(value, inferVariant(value, descriptor));",
      "    }",
      "  }",
      "  runtime.testimony.cells.push(Object.freeze({",
      "    testimonyType: \"cell-execution-testimony.v1\",",
      "    cellId,",
      "    cellExecutionId,",
      "    providerProfileId: typeof descriptor.providerProfileId === \"string\" ? descriptor.providerProfileId : null,",
      "    outcomeVariant: outcome.variant ?? null,",
      "    disposition: outcome.disposition,",
      "    logicalOrder: runtime.testimony.order++",
      "  }));",
      "  return outcome;",
      "}",
      "",
      "async function stepCell(cellId, input, runtime) {",
      "  let fixture;",
      "  try { fixture = fixtureOverride(cellId, input, runtime); }",
      "  catch (error) { return patternOutcome({ code: \"CELL_EXECUTION_FAILED\", message: error instanceof Error ? error.message : String(error) }, \"FAILURE\", \"failed\"); }",
      "  if (fixture !== undefined) return fixture;",
      "  const pattern = groupedPatternAt(cellId);",
      "  if (pattern !== undefined) {",
      "    const resolver = patternResolverByType.get(pattern.patternType);",
      "    if (resolver === undefined) throw new Error(\"EXECUTION_PATTERN_RESOLVER_MISSING: '\" + pattern.patternType + \"'.\");",
      "    const context = {",
      "      async step(targetCellId, targetInput) {",
      "        return runCellOperation(targetCellId, targetInput, runtime);",
      "      },",
      "      async stepMany(targetCellIds, targetInput) {",
      "        const outcomes = [];",
      "        for (const targetCellId of targetCellIds) outcomes.push(await context.step(targetCellId, targetInput));",
      "        return outcomes;",
      "      },",
      "      cancelled: () => runtime.options.signal?.aborted === true",
      "    };",
      "    const execute = typeof resolver.execute === \"function\" ? resolver.execute.bind(resolver) : resolver;",
      "    return execute(pattern, input, context);",
      "  }",
      "  return runCellOperation(cellId, input, runtime);",
      "}",
      "",
      "async function runProjection(projection, input, runtime) {",
      "  const projectionCellIds = new Set((projection.cells ?? []).map((cell) => cell.cellId));",
      "  const routesByFrom = new Map();",
      "  for (const route of projection.routes ?? []) {",
      "    const routes = routesByFrom.get(route.fromCellId) ?? [];",
      "    routes.push(route);",
      "    routesByFrom.set(route.fromCellId, routes);",
      "  }",
      "  for (const routes of routesByFrom.values()) routes.sort((left, right) => (left.toCellId < right.toCellId ? -1 : left.toCellId > right.toCellId ? 1 : 0));",
      "  let current = projection.rootCellId;",
      "  let value = input;",
      "  let result = patternOutcome(input);",
      "  while (typeof current === \"string\" && projectionCellIds.has(current)) {",
      "    const outcome = await stepCell(current, value, runtime);",
      "    result = outcome;",
      "    if (outcome.disposition !== \"completed\") return outcome;",
      "    value = outcome.value;",
      "    const explicit = Array.isArray(outcome.routes) ? outcome.routes.find((route) => projectionCellIds.has(route)) : undefined;",
      "    const route = explicit === undefined ? (routesByFrom.get(current) ?? [])[0] : undefined;",
      "    if (route !== undefined) {",
      "      runtime.testimony.edges.push(Object.freeze({",
      "        testimonyType: \"edge-execution-testimony.v1\",",
      "        edgeId: route.fromCellId + \"->\" + route.toCellId,",
      "        sourceCellId: route.fromCellId,",
      "        destinationCellId: route.toCellId,",
      "        logicalOrder: runtime.testimony.order++",
      "      }));",
      "    }",
      "    current = explicit ?? (route === undefined ? undefined : route.toCellId);",
      "  }",
      "  return result;",
      "}",
      "",
      "function scenarioExecutionOrder() {",
      "  const scenarios = carrier.scenarioCells ?? [];",
      "  const scenarioById = new Map(scenarios.map((scenario) => [scenario.scenarioId, scenario]));",
      "  const incoming = new Set();",
      "  for (const scenario of scenarios) {",
      "    for (const route of scenario.routes ?? []) if (route.targetScenarioId) incoming.add(route.targetScenarioId);",
      "  }",
      "  const queue = scenarios.map((scenario) => scenario.scenarioId).filter((scenarioId) => !incoming.has(scenarioId)).sort();",
      "  const order = [];",
      "  while (queue.length > 0) {",
      "    const scenarioId = queue.shift();",
      "    if (order.includes(scenarioId)) continue;",
      "    order.push(scenarioId);",
      "    const scenario = scenarioById.get(scenarioId);",
      "    for (const route of scenario ? scenario.routes ?? [] : []) {",
      "      if (route.targetScenarioId && !order.includes(route.targetScenarioId)) queue.push(route.targetScenarioId);",
      "    }",
      "  }",
      "  if (order.length === 0) return scenarios.map((scenario) => scenario.scenarioId).sort();",
      "  return order;",
      "}",
      "",
      "function verifyObservedCarrier(graphExecution) {",
      "  const findings = [];",
      "  const cellTestimony = Array.isArray(graphExecution.cellTestimony) ? graphExecution.cellTestimony : [];",
      "  const edgeTestimony = Array.isArray(graphExecution.edgeTestimony) ? graphExecution.edgeTestimony : [];",
      "  for (const cell of cellTestimony) {",
      "    if (!carrierCellIds.has(cell.cellId)) findings.push({ code: \"UNEXPECTED_CELL_EXECUTED\", subjectId: String(cell.cellId), message: \"Observed cell has no carrier address.\" });",
      "    if (cell.providerProfileId === null || cell.providerProfileId === undefined) findings.push({ code: \"PROVIDER_TESTIMONY_GAP\", subjectId: String(cell.cellExecutionId ?? cell.cellId), message: \"Observed cell omitted provider identity.\" });",
      "  }",
      "  for (const edge of edgeTestimony) {",
      "    if (!carrierRouteKeys.has(edge.edgeId)) findings.push({ code: \"UNEXPECTED_EDGE_TRAVERSED\", subjectId: String(edge.edgeId), message: \"Observed route has no carrier address.\" });",
      "  }",
      "  return findings;",
      "}",
      "",
      "function observedPathDigest(testimony) {",
      "  return \"sha256:\" + crypto.createHash(\"sha256\").update(JSON.stringify({",
      "    cells: testimony.cells.map((cell) => ({ cellId: cell.cellId, cellExecutionId: cell.cellExecutionId })),",
      "    edges: testimony.edges.map((edge) => edge.edgeId)",
      "  })).digest(\"hex\");",
      "}",
      "",
      "export async function executeCapability(input, options = {}) {",
      "  const effectContext = options.effectContext ?? createGovernedEffectContext();",
      "  const rootExecutionId = typeof options.rootExecutionId === \"string\" ? options.rootExecutionId : \"execution:\" + carrier.capabilityId;",
      "  const runtime = {",
      "    options,",
      "    effectContext,",
      "    rootInput: input,",
      "    rootExecutionId,",
      "    fixtureOccurrence: new Map(),",
      "    occurrences: new Map(),",
      "    testimony: { cells: [], edges: [], order: 0 }",
      "  };",
      "  const executions = [];",
      "  let final = null;",
      "  for (const scenarioId of scenarioExecutionOrder()) {",
      "    const projection = (carrier.eventExecutionProjections ?? []).find((candidate) => candidate.parentScenarioId === scenarioId);",
      "    if (projection === undefined) continue;",
      "    const walked = await runProjection(projection, final === null ? input : final.value, runtime);",
      "    const scenarioMeta = scenarioByScenarioId[scenarioId];",
      "    const result = walked.disposition === \"completed\" && scenarioMeta !== undefined",
      "      ? patternOutcome(walked.value, inferVariant(walked.value, scenarioMeta), \"completed\")",
      "      : walked;",
      "    final = result;",
      "    executions.push({",
      "      executionId: rootExecutionId + \":\" + scenarioId,",
      "      rootExecutionId,",
      "      parentExecutionId: null,",
      "      scenarioId,",
      "      disposition: result.disposition,",
      "      outcome: null",
      "    });",
      "    if (result.disposition !== \"completed\") break;",
      "  }",
      "  const graphExecution = Object.freeze({",
      "    disposition: final === null ? \"failed\" : final.disposition,",
      "    outcome: final === null ? null : final.value,",
      "    outcomeVariant: final === null ? \"SUCCESS\" : final.variant,",
      "    cellTestimony: Object.freeze([...runtime.testimony.cells]),",
      "    edgeTestimony: Object.freeze([...runtime.testimony.edges]),",
      "    observedPathDigest: observedPathDigest(runtime.testimony)",
      "  });",
      "  return {",
      "    disposition: graphExecution.disposition === \"completed\" ? \"terminated\" : graphExecution.disposition,",
      "    outcome: graphExecution.outcome,",
      "    outcomeVariant: graphExecution.outcomeVariant,",
      "    executions,",
      "    observations: [],",
      "    graphExecution",
      "  };",
      "}",
      "",
      "export async function runFixture(fixtureId, options = {}) {",
      "  const fixture = (fixtures.fixtures ?? []).find((candidate) => candidate.fixtureId === fixtureId);",
      "  if (fixture === undefined) throw new Error(\"UNKNOWN_PROJECTED_FIXTURE: '\" + fixtureId + \"'.\");",
      "  const graphOutcomeCatalog = { ...(fixtures.graphOutcomeCatalog ?? {}), ...(fixture.graphOutcomeCatalog ?? {}) };",
      "  return executeCapability(resolveFixtureGraphValue(fixture.input, graphOutcomeCatalog), {",
      "    ...options,",
      "    portOutcomes: { ...(fixtures.portOutcomes ?? {}), ...(fixture.portOutcomes ?? {}) },",
      "    graphOutcomes: fixture.graphOutcomes,",
      "    graphOutcomeCatalog",
      "  });",
      "}",
      "",
      "export function conformance(observedExecution = null) {",
      "  const findings = observedExecution && observedExecution.graphExecution",
      "    ? verifyObservedCarrier(observedExecution.graphExecution)",
      "    : [{ code: \"EXECUTION_NOT_OBSERVED\" }];",
      "  findings.sort((left, right) => (left.code < right.code ? -1 : left.code > right.code ? 1 : 0));",
      "  const closures = Object.fromEntries(conformanceClosures.map((closureId) => [closureId, {",
      "    closureId,",
      "    disposition: findings.length === 0 ? \"PASS\" : \"FAIL\",",
      "    findings",
      "  }]));",
      "  return {",
      "    queryId: \"semantic-execution-graph-conformance\",",
      "    capabilityId,",
      "    closures,",
      "    platformMechanics: { disposition: \"RESOLVED\", resolutions: [] },",
      "    executableOrigin: \"PROJECTED_ONLY\",",
      "    admissionDisposition: findings.length === 0 ? \"ADMITTED\" : \"REJECTED\",",
      "    findings",
      "  };",
      "}",
      "",
      "export async function cli(argv = process.argv.slice(2)) {",
      "  const encodedInput = argv[0] ?? (!process.stdin.isTTY ? fs.readFileSync(0, \"utf8\").trim() : \"\");",
      "  if (!encodedInput) throw new Error(\"Expected canonical JSON input as one argument or on stdin.\");",
      "  if (encodedInput.startsWith(\"--fixture=\")) {",
      "    const fixtureId = encodedInput.slice(\"--fixture=\".length);",
      "    const result = await runFixture(fixtureId);",
      "    process.stdout.write(JSON.stringify(result) + \"\\n\");",
      "    const fixture = (fixtures.fixtures ?? []).find((candidate) => candidate.fixtureId === fixtureId);",
      "    process.exitCode = fixture && result.disposition === fixture.expected.disposition ? 0 : 1;",
      "    return result;",
      "  }",
      "  let parsed;",
      "  try { parsed = JSON.parse(encodedInput); }",
      "  catch (error) {",
      "    if (encodedInput.startsWith(\"{\") || encodedInput.startsWith(\"[\") || encodedInput.startsWith(\"\\\"\")) throw error;",
      "    parsed = encodedInput;",
      "  }",
      "  const result = await executeCapability(parsed);",
      "  process.stdout.write(JSON.stringify(result) + \"\\n\");",
      "  process.exitCode = result.disposition !== \"terminated\" ? 1",
      "    : result.outcome && result.outcome.interfaceExitDisposition === \"NONZERO\" ? 1 : 0;",
      "  return result;",
      "}",
      "",
      "export { valueAt };",
      ""
    );
    return `${lines.join("\n")}\n`;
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
