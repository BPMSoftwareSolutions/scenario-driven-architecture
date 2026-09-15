import path from "node:path";
import { pathToFileURL } from "node:url";
import type { ConsumerExecutionEmbodimentPlanV3, ExecutionCell } from "@sda/semantic-execution-graph-resolver";
import { sha256 } from "../../../primitives/sha256.js";
import type { ConsumerProjectionPlanFile } from "../../model/consumer-projection-plan.js";
import type { ConsumerInterfaceAuthority, JsonRecord } from "../../model/consumer-workspace-facts.js";
import { emitExpression, expressionPrelude } from "../expression-emitter.js";
import type { MechanicRegistry, MechanicResolution } from "../mechanic-registry.js";

const COLLECTION_OPERATORS = new Set(["map", "flat-map", "filter", "find", "some", "every"]);

export interface CapabilityExecutionEmitterInput {
  readonly repositoryRoot: string;
  readonly workspaceRoot: string;
  readonly plan: ConsumerExecutionEmbodimentPlanV3;
  readonly registry: MechanicRegistry;
  readonly fixtures: JsonRecord;
  readonly interfaceAuthority: ConsumerInterfaceAuthority;
  readonly sourcePointers: readonly string[];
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

export class CapabilityExecutionEmitter {
  emit(input: CapabilityExecutionEmitterInput): readonly ConsumerProjectionPlanFile[] {
    const { plan, registry } = input;
    const graph = plan.canonicalGraph;
    const projectedNodeDir = path.join(input.workspaceRoot, "projected", "node");
    const moduleReference = (repositoryRelative: string): string => {
      const absolute = path.resolve(input.repositoryRoot, repositoryRelative);
      const relative = path.relative(projectedNodeDir, absolute).replaceAll("\\", "/");
      if (relative.length === 0 || path.isAbsolute(relative)) return pathToFileURL(absolute).href;
      return relative.startsWith(".") ? relative : `./${relative}`;
    };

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

    const compiledCells = graph.cells
      .map((cell) => ({ cell, expression: cellExpression(cell) }))
      .filter((candidate): candidate is { readonly cell: ExecutionCell; readonly expression: JsonRecord } => candidate.expression !== null);

    for (const { resolution } of slotResolutions) {
      if (resolution.sourceUnit === "composition" && resolution.composition !== "declarative-value") {
        throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '${resolution.mechanicId}'`);
      }
    }
    const validatorCapabilityId = String((input.interfaceAuthority as JsonRecord).contractValidatorCapabilityId ?? "");
    const validatorResolution = registry.resolve(validatorCapabilityId);
    const identityContractAdmission = validatorResolution.sourceUnit === "composition" &&
      validatorResolution.composition === "identity-admit";
    const declaredReads = slotResolutions.filter(({ resolution }) => resolution.sourceUnit === "declared-read");
    const portResolutions = new Map<string, { readonly resolution: MechanicResolution; readonly alias: string }>();
    const portImports: { readonly alias: string; readonly module: string; readonly exportName: string }[] = [];
    const portAliases = new Map<string, string>();
    for (const { resolution } of slotResolutions) {
      if (resolution.portModule.length === 0 || resolution.sourceUnit === "declared-read") continue;
      const key = `${resolution.portModule}#${resolution.portExport}`;
      let alias = portAliases.get(key);
      if (!alias) {
        alias = `declaredPort${portImports.length}`;
        portAliases.set(key, alias);
        portImports.push({ alias, module: resolution.portModule, exportName: resolution.portExport });
      }
      portResolutions.set(resolution.mechanicId, { resolution, alias });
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
        edgeBindings.push({ bindingAuthorityId, kind: "expression", expression: emitExpression(expression).expression });
        continue;
      }
      throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '${platformCapabilityId}'`);
    }

    const body = this.renderExecutionBody({
      ...input,
      moduleReference,
      compiledCells,
      declaredReads,
      portImports,
      portResolutions,
      edgeBindings,
      identityContractAdmission
    });
    const runtime = this.renderRuntime();
    const query = this.renderQuery();
    const test = this.renderProjectedTest();
    const files: ConsumerProjectionPlanFile[] = [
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

  private renderExecutionBody(options: CapabilityExecutionEmitterInput & {
    readonly moduleReference: (repositoryRelative: string) => string;
    readonly compiledCells: readonly { readonly cell: ExecutionCell; readonly expression: JsonRecord }[];
    readonly declaredReads: readonly { readonly binding: { readonly mechanicId: string }; readonly resolution: MechanicResolution }[];
    readonly portImports: readonly { readonly alias: string; readonly module: string; readonly exportName: string }[];
    readonly portResolutions: ReadonlyMap<string, { readonly resolution: MechanicResolution; readonly alias: string }>;
    readonly edgeBindings: readonly EdgeBindingRealization[];
    readonly identityContractAdmission: boolean;
  }): string {
    const { plan, registry, moduleReference } = options;
    const graph = plan.canonicalGraph;
    const lines: string[] = [];
    const push = (...values: string[]): void => { lines.push(...values); };
    push(
      "// GENERATED CAPABILITY EXECUTION BODY. Do not hand-edit.",
      `// canonicalGraphDigest: ${plan.canonicalGraphDigest}`,
      `// realizedGraphDigest: ${plan.realizedGraphDigest}`,
      "import fs from \"node:fs\";",
      "import crypto from \"node:crypto\";",
      `import { GraphTokenScheduler, verifyObservedTopology } from ${literal(moduleReference(`${registry.providerModuleRoot}/semantic-execution-graph/index.js`))};`,
      `import { createSynchronousSchemaAdmission } from ${literal(moduleReference(`${registry.providerModuleRoot}/schema-contract-admission-provider.mjs`))};`,
      `import { bindValueAt, createGovernedEffectContext, valueAt } from ${literal(moduleReference(`${registry.providerModuleRoot}/native-mechanic-primitives.mjs`))};`
    );
    if (options.declaredReads.length > 0) {
      const declaredRead = options.declaredReads[0]!.resolution;
      push(`import { ${declaredRead.portExport} } from ${literal(moduleReference(declaredRead.portModule))};`);
    }
    for (const port of options.portImports) {
      push(`import { ${port.exportName} as ${port.alias} } from ${literal(moduleReference(port.module))};`);
    }
    push(
      "",
      `export const capabilityId = ${literal(plan.capabilityId)};`,
      `export const canonicalGraphDigest = ${literal(plan.canonicalGraphDigest)};`,
      `export const realizedGraphDigest = ${literal(plan.realizedGraphDigest)};`,
      `export const canonicalGraph = ${json(graph)};`,
      `export const realizationOverlay = ${json(plan.realizationOverlay)};`,
      `export const contractCatalog = ${json(plan.contractCatalog)};`,
      `export const bindingAuthorities = ${json(plan.bindingAuthorities ?? [])};`,
      `export const fixtures = ${json(options.fixtures)};`,
      `export const conformanceClosures = ${json(plan.conformanceClosures)};`,
      ""
    );
    if (options.compiledCells.length > 0) {
      push(expressionPrelude().trimEnd(), "");
    }
    push(
      `const profileIds = ${json(uniqueSorted(plan.realizationOverlay.providerBindings.map((binding) => binding.providerProfileId)))};`,
      "const cellById = new Map(canonicalGraph.cells.map((cell) => [cell.cellId, cell]));",
      `const COLLECTION_OPERATORS = new Set(${json([...COLLECTION_OPERATORS])});`,
      ""
    );
    push("const pureCells = {");
    for (const { cell, expression } of options.compiledCells) {
      const emitted = emitExpression(expression);
      const op = String(expression.op);
      const isCollection = COLLECTION_OPERATORS.has(op);
      const source = isCollection && expression.from !== undefined ? emitExpression(expression.from).expression : null;
      push(
        `  ${literal(cell.cellId)}: {`,
        `    op: ${literal(op)},`,
        `    evaluate: (scope) => (${emitted.expression})${source === null ? "" : ","}`
      );
      if (source !== null) push(`    source: (scope) => (${source})`);
      push("  },");
    }
    push("};", "");
    push(
      "const declaredPorts = new Map([",
      ...[...options.portResolutions.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([mechanicId, port]) => `  [${literal(mechanicId)}, { invocation: ${literal(port.resolution.invocation)}, invoke: ${port.alias} }],`),
      "]);",
      ""
    );
    push("const edgeBindings = {");
    for (const edge of [...options.edgeBindings].sort((left, right) => left.bindingAuthorityId.localeCompare(right.bindingAuthorityId))) {
      push(edge.kind === "declarative-output"
        ? `  ${literal(edge.bindingAuthorityId)}: { kind: "declarative-output", output: ${json(edge.output)} },`
        : `  ${literal(edge.bindingAuthorityId)}: { kind: "expression", evaluate: (scope) => (${edge.expression}) },`);
    }
    push(
      "};",
      "",
      "async function projectBinding(bindingAuthorityId, input, context) {",
      "  const edge = edgeBindings[bindingAuthorityId];",
      "  if (!edge) throw new Error(\"EDGE_BINDING_REALIZATION_MISSING: '\" + bindingAuthorityId + \"'.\");",
      "  if (edge.kind === \"declarative-output\") return structuredClone(edge.output);",
      "  return edge.evaluate({ input, root: context.rootInput });",
      "}",
      ""
    );
    push(
      "function scenarioIdForCell(cellId) {",
      "  let cell = cellById.get(cellId);",
      "  while (cell && cell.altitude !== \"scenario\") cell = cell.parentCellId ? cellById.get(cell.parentCellId) : undefined;",
      "  return cell && cell.altitude === \"scenario\" ? cell.semanticAddress.split(\"/scenario/\").at(-1) : undefined;",
      "}",
      "",
      "function fixtureTerminalCells(graph) {",
      "  const decompositionByParent = new Map(graph.decompositions.map((item) => [item.parentCellId, item]));",
      "  const result = new Map();",
      "  for (const cell of graph.cells.filter((item) => item.altitude === \"scenario\")) {",
      "    const decomposition = decompositionByParent.get(cell.cellId);",
      "    const cursor = decomposition && decomposition.exitCellIds.length > 0 ? decomposition.exitCellIds[decomposition.exitCellIds.length - 1] : cell.cellId;",
      "    if (cursor) result.set(cursor, scenarioIdForCell(cell.cellId));",
      "  }",
      "  return result;",
      "}",
      "",
      "const terminalCells = fixtureTerminalCells(canonicalGraph);",
      "const bindingUrl = import.meta.url;",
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
      "async function invokeDeclaredPort(port, configuration, input, context, effectContext) {",
      "  if (configuration.invocationCondition !== undefined) {",
      "    const condition = configuration.invocationCondition;",
      "    if (!condition || typeof condition.path !== \"string\" || !Object.hasOwn(condition, \"equals\") || condition.whenFalse !== \"preserve-carrier\") {",
      "      throw new Error(\"DIRECT_PROVIDER_INVOCATION_CONDITION_INVALID\");",
      "    }",
      "    if (valueAt(input, condition.path) !== condition.equals) return structuredClone(input);",
      "  }",
      "  if (configuration.requestPath === undefined && configuration.resultPath === undefined) {",
      "    if (port.invocation === \"url-context\") return port.invoke(configuration, input, bindingUrl);",
      "    if (port.invocation === \"effects\") return port.invoke(configuration, input, context, effectContext);",
      "    return port.invoke(configuration, input, context, bindingUrl);",
      "  }",
      "  if (typeof configuration.requestPath !== \"string\" || typeof configuration.resultPath !== \"string\") {",
      "    throw new Error(\"DIRECT_PROVIDER_CARRIER_BINDING_INVALID\");",
      "  }",
      "  const request = valueAt(input, configuration.requestPath);",
      "  if (request === undefined) throw new Error(\"DIRECT_PROVIDER_REQUEST_PATH_MISSING: '\" + configuration.requestPath + \"'\");",
      "  const outcome = port.invocation === \"effects\"",
      "    ? await port.invoke(configuration, request, context, effectContext)",
      "    : await port.invoke(configuration, request, context, bindingUrl);",
      "  return bindValueAt(input, configuration.resultPath, outcome);",
      "}",
      ""
    );
    if (options.declaredReads.length > 0) {
      const declaredRead = options.declaredReads[0]!.resolution;
      push(`const declaredReadProvider = ${declaredRead.portExport};`, "");
    }
    push(
      "export async function executeCapability(input, options = {}) {",
      "  const effectContext = options.effectContext ?? createGovernedEffectContext();",
      "  const occurrenceByCell = new Map();",
      "  const fixtureOccurrence = new Map();"
    );
    if (options.declaredReads.length > 0) {
      push("  const readProvider = declaredReadProvider({ readQuery: options.readQuery, databaseRoot: options.databaseRoot });");
    }
    push(
      "  const invoke = async (cellInput, context) => {",
      "    const scenarioId = terminalCells.get(context.cellId);",
      "    const configuration = context.configuration;",
      "    const cell = cellById.get(context.cellId);",
      "    const portId = configuration && configuration.kind === \"invoke-port\" && typeof configuration.portId === \"string\"",
      "      ? configuration.portId",
      "      : cell ? cell.semanticAddress.split(\"#/\")[0] : undefined;",
      "    const portOutcome = portId !== undefined && options.portOutcomes ? options.portOutcomes[portId] : undefined;",
      "    const declared = (scenarioId !== undefined && options.graphOutcomes ? options.graphOutcomes[scenarioId] : undefined) ?? (",
      "      portOutcome !== undefined ? { outcomeValue: fixturePortOutput(portId, portOutcome, cellInput) } : undefined",
      "    );",
      "    if (declared !== undefined) {",
      "      const occurrenceKey = scenarioId ?? portId;",
      "      const occurrence = fixtureOccurrence.get(occurrenceKey) ?? 0;",
      "      fixtureOccurrence.set(occurrenceKey, occurrence + 1);",
      "      const selected = Array.isArray(declared) ? declared[Math.min(occurrence, declared.length - 1)] : declared;",
      "      if (!selected || typeof selected !== \"object\" || Array.isArray(selected)) throw new Error(\"FIXTURE_GRAPH_OUTCOME_INVALID: '\" + occurrenceKey + \"'.\");",
      "      const referencedValue = typeof selected.outcomeRef === \"string\" && options.graphOutcomeCatalog ? options.graphOutcomeCatalog[selected.outcomeRef] : undefined;",
      "      if (typeof selected.outcomeRef === \"string\" && referencedValue === undefined) throw new Error(\"FIXTURE_GRAPH_OUTCOME_REFERENCE_MISSING: '\" + selected.outcomeRef + \"'.\");",
      "      const fixtureValue = resolveFixtureGraphValue(",
      "        selected.outcomeValue ?? referencedValue ?? (input !== null && typeof input === \"object\" && !Array.isArray(input)",
      "          ? { ...structuredClone(input), ...(selected.outcomeVariant ? { outcomeVariant: selected.outcomeVariant } : {}) }",
      "          : cellInput),",
      "        options.graphOutcomeCatalog ?? {}",
      "      );",
      "      return {",
      "        outcomeValue: structuredClone(fixtureValue),",
      "        ...(selected.outcomeVariant ? { outcomeVariant: selected.outcomeVariant } : {}),",
      "        ...(selected.disposition ? { disposition: selected.disposition } : {})",
      "      };",
      "    }",
      "    const bindingConfiguration = configuration && configuration.binding ? configuration.binding.configuration : undefined;",
      "    const expression = bindingConfiguration && bindingConfiguration.expression !== undefined ? bindingConfiguration.expression : configuration;",
      "    if (expression && typeof expression === \"object\" && typeof expression.op === \"string\") {",
      "      const compiled = pureCells[context.cellId];",
      "      if (!compiled) throw new Error(\"CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '\" + expression.op + \"'\");",
      "      const transformationInput = context.decompositionInput ?? cellInput;",
      "      const scope = { input: transformationInput, root: context.rootInput };",
      "      let outcomeValue;",
      "      try { outcomeValue = compiled.evaluate(scope); }",
      "      catch { return { outcomeValue: cellInput, outcomeVariant: \"VALUE\" }; }",
      "      if (outcomeValue === undefined) {",
      "        const pathScope = compiled.op === \"path\" ? (compiled.from ?? \"input\") : null;",
      "        if (pathScope === \"input\" || pathScope === \"root\") return { outcomeValue: false, outcomeVariant: \"FALSE\" };",
      "        throw new Error(\"LEXICAL_BINDING_NOT_AVAILABLE_AT_CELL_ALTITUDE\");",
      "      }",
      "      if (COLLECTION_OPERATORS.has(compiled.op)) {",
      "        const occurrence = occurrenceByCell.get(context.cellId) ?? 0;",
      "        occurrenceByCell.set(context.cellId, occurrence + 1);",
      "        let source = [];",
      "        try { source = compiled.source ? compiled.source(scope) : []; }",
      "        catch { source = undefined; }",
      "        const iterations = Array.isArray(source) ? source.length : 0;",
      "        return { outcomeValue, outcomeVariant: occurrence < iterations ? \"CONTINUE\" : \"STOP\" };",
      "      }",
      "      return { outcomeValue };",
      "    }",
      "    if (configuration && configuration.kind === \"invoke-port\" && configuration.binding) {",
      "      const sourceBinding = configuration.binding;",
      "      const platformCapabilityId = sourceBinding.platformCapabilityId;",
      "      const sourceConfiguration = sourceBinding.configuration ?? {};",
      "      if (platformCapabilityId === \"sda-declarative-value-port.v1\") {",
      "        return { outcomeValue: structuredClone(sourceConfiguration.outcome) };",
      "      }"
    );
    if (options.declaredReads.length > 0) {
      push(
        "      if (typeof sourceConfiguration.statement === \"string\") {",
        "        return { outcomeValue: await readProvider(cellInput, context) };",
        "      }"
      );
    }
    push(
      "      const declaredPort = declaredPorts.get(platformCapabilityId);",
      "      if (declaredPort) return { outcomeValue: await invokeDeclaredPort(declaredPort, sourceConfiguration, cellInput, context, effectContext) };",
      "      throw new Error(\"MISSING_SDA_PLATFORM_CAPABILITY: '\" + platformCapabilityId + \"'\");",
      "    }",
      "    if (context.authorityId === \"mechanic:identity.v1\") return { outcomeValue: cellInput, outcomeVariant: \"VALUE\" };",
      "    throw new Error(\"UNDECLARED_EXECUTION_MECHANIC: '\" + context.cellId + \"'.\");",
      "  };",
      "  const providers = Object.fromEntries(profileIds.map((profileId) => [profileId, invoke]));",
      options.identityContractAdmission
        ? "  const contractAdmission = { admits: () => true };"
        : "  const contractAdmission = createSynchronousSchemaAdmission(contractCatalog && contractCatalog.contracts ? contractCatalog : { ...contractCatalog, contracts: {} });",
      "  const graphResult = await new GraphTokenScheduler(canonicalGraph, realizationOverlay, {",
      "    providers,",
      "    ...(typeof options.rootExecutionId === \"string\" ? { rootExecutionId: options.rootExecutionId } : {}),",
      "    cancelled: () => options.signal?.aborted === true,",
      "    admitContract: (contractId, value) => contractAdmission.admits(contractId, value),",
      "    projectBinding",
      "  }).execute(input);",
      "  const executions = graphResult.cellTestimony",
      "    .filter((item) => item.cellAltitude === \"scenario\")",
      "    .map((item) => ({",
      "      executionId: item.cellExecutionId,",
      "      rootExecutionId: item.rootExecutionId,",
      "      parentExecutionId: item.parentCellExecutionId,",
      "      scenarioId: scenarioIdForCell(item.cellId),",
      "      disposition: item.disposition,",
      "      outcome: null",
      "    }));",
      "  return {",
      "    disposition: graphResult.disposition === \"completed\" ? \"terminated\" : graphResult.disposition,",
      "    outcome: graphResult.outcome,",
      "    outcomeVariant: graphResult.outcomeVariant,",
      "    executions,",
      "    observations: [],",
      "    graphExecution: graphResult",
      "  };",
      "}",
      "",
      "export async function runFixture(fixtureId, options = {}) {",
      "  const fixture = (fixtures.fixtures ?? []).find((candidate) => candidate.fixtureId === fixtureId);",
      "  if (!fixture) throw new Error(\"UNKNOWN_PROJECTED_FIXTURE: '\" + fixtureId + \"'.\");",
      "  const graphOutcomeCatalog = { ...(fixtures.graphOutcomeCatalog ?? {}), ...(fixture.graphOutcomeCatalog ?? {}) };",
      "  return executeCapability(resolveFixtureGraphValue(fixture.input, graphOutcomeCatalog), {",
      "    ...options,",
      "    portOutcomes: { ...(fixtures.portOutcomes ?? {}), ...(fixture.portOutcomes ?? {}) },",
      "    graphOutcomes: fixture.graphOutcomes,",
      "    graphOutcomeCatalog",
      "  });",
      "}",
      "",
      "export const fixtureIds = (fixtures.fixtures ?? []).map((fixture) => fixture.fixtureId);",
      "",
      "export function conformance(observedExecution = null) {",
      "  const topology = observedExecution && observedExecution.graphExecution",
      "    ? verifyObservedTopology(canonicalGraph, observedExecution.graphExecution.cellTestimony, observedExecution.graphExecution.edgeTestimony)",
      "    : { disposition: \"NON_CONFORMING\", findings: [{ code: \"EXECUTION_NOT_OBSERVED\" }] };",
      "  const findings = topology.findings ?? [];",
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
      "  bindingAuthorities,",
      "  capabilityId,",
      "  canonicalGraph,",
      "  canonicalGraphDigest,",
      "  cli,",
      "  conformance,",
      "  executeCapability,",
      "  fixtureIds,",
      "  fixtures,",
      "  realizedGraphDigest,",
      "  realizationOverlay,",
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
