"use strict";

const fs = require("node:fs");
const crypto = require("node:crypto");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const Ajv2020 = require("ajv/dist/2020").default;
const { AjvSchemaAdmission } = require("../../artifacts/tools/dist/adapters/contracts/ajv-schema-admission.cjs");

const REPO_ROOT = path.resolve(__dirname, "../..");
const D = `sha256:${"a".repeat(64)}`;

async function api() {
  return import("@sda/semantic-execution-graph-resolver");
}

function cell(id, options = {}) {
  const slot = options.slot === false ? undefined : `slot:${id}`;
  return {
    cellId: id,
    semanticAddress: `fixture/${id}`,
    altitude: options.altitude ?? "mechanic",
    parentCellId: options.parentCellId ?? null,
    input: { portId: `${id}:input`, contractId: options.inputContract ?? "value.v1", ...(options.cardinality ? { cardinality: options.cardinality } : {}) },
    execution: {
      kind: options.kind ?? (options.altitude === "physical" ? "physical" : "mechanic"),
      authorityId: options.authorityId ?? `authority:${id}`,
      authorityDigest: D,
      protocolRef: "cell-execution-protocol.v1",
      ...(slot ? { providerSlotId: slot } : {}),
      ...(options.primitiveProfileId ? { primitiveProfileId: options.primitiveProfileId } : {})
    },
    outcome: { portId: `${id}:outcome`, contractId: options.outcomeContract ?? "value.v1", variants: options.variants ?? ["SUCCESS"] },
    sourcePointers: [`fixture.json#/${id}`],
    sourceAuthorityDigests: [D],
    ...(options.terminal ? { terminal: true } : {})
  };
}

function edge(id, kind, from, to, options = {}) {
  return {
    edgeId: id,
    kind,
    from: { cellId: from.cellId, portId: from.outcome.portId },
    to: { cellId: to.cellId, portId: kind === "return" ? to.outcome.portId : to.input.portId },
    edgeContractId: to.input.contractId,
    authorityDigest: D,
    sourcePointers: [`fixture.json#/edges/${id}`],
    ...options
  };
}

function graph(id, root, cells, edges, options = {}) {
  return {
    graphType: "sda-semantic-execution-graph.v1",
    graphId: `graph:${id}`,
    graphVersion: "1.0.0",
    rootCellId: root.cellId,
    authority: { capabilityId: id, authorityDigest: D, sourceRefs: ["fixture.json"] },
    cells,
    edges,
    decompositions: options.decompositions ?? [],
    edgeGroups: options.edgeGroups ?? [],
    recurrenceAuthorities: options.recurrenceAuthorities ?? [],
    requiredProviderSlots: cells.filter((item) => item.execution.providerSlotId).map((item) => ({
      slotId: item.execution.providerSlotId,
      cellId: item.cellId,
      mechanicId: item.cellId,
      profileConstraints: ["deterministic"]
    }))
  };
}

async function overlayFor(source, providersByCell = {}) {
  const { canonicalGraphDigest, sha256 } = await api();
  return {
    overlayType: "execution-graph-realization-overlay.v1",
    overlayId: `overlay:${source.graphId}:node`,
    graphId: source.graphId,
    canonicalGraphDigest: canonicalGraphDigest(source),
    targetId: "node",
    providerBindings: source.requiredProviderSlots.map((slot) => ({
      slotId: slot.slotId,
      cellId: slot.cellId,
      mechanicId: slot.mechanicId,
      providerProfileId: providersByCell[slot.cellId] ?? `provider:${slot.cellId}`,
      providerProfileDigest: sha256({ cellId: slot.cellId }),
      implementationRef: "fixture-provider"
    })),
    physicalCells: [],
    physicalEdges: []
  };
}

test("workstream A contracts are closed and admit the universal cell protocol", () => {
  const admission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel/schemas"));
  assert.deepEqual(admission.unresolvedSchemaFiles(), []);
  const protocol = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "kernel/contracts/execution/cell-execution-protocol.v1.json"), "utf8"));
  assert.equal(admission.validate(protocol, "cell-execution-protocol.schema.json").valid, true);
  assert.deepEqual(protocol.steps.map((step) => step.sequence), [0, 1, 2, 3, 4]);
  for (const authorityRef of ["semantic-value-mechanics.authority.v1.json", "platform-effect-mechanics.authority.v1.json"]) {
    const authority = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "kernel/semantic-authority/consumer", authorityRef), "utf8"));
    const result = admission.validate(authority, "mechanic-authority.schema.json");
    assert.equal(result.valid, true, JSON.stringify(result.errors, null, 2));
    assert.ok(authority.mechanics.every((item) => item.inputContractId && item.outcomeContractId && item.conformanceRefs.length > 0));
  }
  const languageConformance = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "conformance/execution-graph/language-graph-v1-conformance.json"), "utf8"));
  assert.equal(admission.validate(languageConformance, "language-execution-graph-conformance.schema.json").valid, true);
  assert.deepEqual(languageConformance.targets.filter((item) => item.status === "ADMITTED").map((item) => item.targetId).sort(), ["cpp", "csharp", "go", "java", "node", "python"]);
  assert.deepEqual(languageConformance.targets.filter((item) => item.status === "HELD").map((item) => item.targetId), []);
});

test("workstream D resolves graph mechanics through admitted resolver boundaries", async () => {
  const authorityRoot = path.join(REPO_ROOT, "kernel/semantic-authority/consumer");
  const runtimeRoot = path.join(REPO_ROOT, "languages/typescript/runtimes/node");
  const pure = JSON.parse(fs.readFileSync(path.join(authorityRoot, "semantic-value-mechanics.authority.v1.json"), "utf8"));
  const effects = JSON.parse(fs.readFileSync(path.join(authorityRoot, "platform-effect-mechanics.authority.v1.json"), "utf8"));
  const registry = JSON.parse(fs.readFileSync(path.join(authorityRoot, "node-mechanic-registry.authority.v1.json"), "utf8"));

  assert.ok(pure.mechanics.every((mechanic) =>
    mechanic.authoringForm?.expressedAs === "semantic-transformation-expression.v1" &&
    mechanic.authoringForm.operation === mechanic.mechanicId));
  assert.ok(effects.mechanics.every((mechanic) => mechanic.nativeFloor === true));
  assert.equal(fs.existsSync(path.join(runtimeRoot, "node-native-mechanic-providers.mjs")), false);
  assert.equal(fs.existsSync(path.join(runtimeRoot, "node-graph-mechanic-providers.mjs")), false);
  assert.equal(fs.existsSync(path.join(runtimeRoot, "node-graph-physical-providers.mjs")), false);

  const pureProfile = registry.graphProviderProfiles.find((profile) => profile.effectClassification === "pure");
  const effectProfile = registry.graphProviderProfiles.find((profile) => profile.effectClassification === "effect");
  assert.equal(pureProfile.mechanicAuthorityDigest, pure.authorityDigest);
  assert.equal(effectProfile.mechanicAuthorityDigest, effects.authorityDigest);
  assert.equal(pureProfile.providerModule, "semantic-transformation-evaluator.mjs");
  assert.equal(effectProfile.providerModule, "semantic-execution-graph/scheduler.js");
  for (const profile of registry.graphProviderProfiles) {
    const modulePath = path.join(runtimeRoot, profile.providerModule);
    assert.equal(fs.existsSync(modulePath), true, modulePath);
    const loaded = await import(pathToFileURL(modulePath).href);
    assert.equal(typeof loaded[profile.providerExport], "function");
  }
});

test("execution-vector projection contracts no longer admit open object shells", () => {
  const contractsRoot = path.join(REPO_ROOT, "capabilities/sda-tooling/execution-vector-projection/contracts");
  const admission = new AjvSchemaAdmission(contractsRoot);
  assert.deepEqual(admission.unresolvedSchemaFiles(), []);
  for (const schemaFile of admission.listSchemaFiles()) {
    const schema = JSON.parse(fs.readFileSync(path.join(contractsRoot, schemaFile), "utf8"));
    assert.equal(schema.type === "object" && schema.properties === undefined && schema.required === undefined, false, `${schemaFile} remains an open shell`);
    if (schema.type === "object") assert.equal(schema.additionalProperties, false, schemaFile);
  }
});

test("plan v3 and its graph/overlay payload are schema-admitted as one catalog", () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "conformance/execution-graph/fixtures/cross-target-selection.plan.v3.json"), "utf8"));
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  for (const schemaFile of fs.readdirSync(path.join(REPO_ROOT, "kernel/schemas")).filter((file) => file.endsWith(".schema.json"))) {
    const schema = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "kernel/schemas", schemaFile), "utf8"));
    ajv.addSchema(schema);
    const filenameId = `https://schemas.scenario-driven.dev/kernel/${schemaFile}`;
    if (schema.$id !== filenameId) ajv.addSchema({ ...schema, $id: filenameId });
  }
  const planSchema = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "capabilities/sda-platform/consumer-execution-embodiment/contracts/consumer-execution-embodiment-plan.v3.schema.json"), "utf8"));
  const validate = ajv.compile(planSchema);
  assert.equal(validate(fixture.plan), true, JSON.stringify(validate.errors, null, 2));
});

test("Node reproduces the shared canonical cross-target path", async () => {
  const { GraphTokenScheduler } = await api();
  const fixture = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "conformance/execution-graph/fixtures/cross-target-selection.plan.v3.json"), "utf8"));
  const providers = {
    "portable:cell:choose": (input) => ({ outcomeValue: input, outcomeVariant: input.route }),
    "portable:cell:left": (input) => ({ outcomeValue: { selected: "LEFT", requestId: input.requestId } }),
    "portable:cell:right": (input) => ({ outcomeValue: { selected: "RIGHT", requestId: input.requestId } })
  };
  const result = await new GraphTokenScheduler(fixture.plan.canonicalGraph, fixture.plan.realizationOverlay, {
    providers,
    rootExecutionId: fixture.rootExecutionId
  }).execute(fixture.input);
  assert.equal(result.observedPathDigest, fixture.expected.observedPathDigest);
  assert.deepEqual(result.outcome, fixture.expected.outcome);
  const admission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel/schemas"));
  assert.equal(admission.validate(fixture.plan.canonicalGraph, "semantic-execution-graph.schema.json").valid, true);
  assert.equal(admission.validate(fixture.plan.realizationOverlay, "execution-graph-realization-overlay.schema.json").valid, true);
  for (const item of result.cellTestimony) assert.equal(admission.validate(item, "cell-execution-testimony.schema.json").valid, true);
  for (const item of result.edgeTestimony) assert.equal(admission.validate(item, "edge-execution-testimony.schema.json").valid, true);
});

test("canonical compiler deterministically replaces the generic linear topology", async () => {
  const { SemanticExecutionGraphCompiler, canonicalGraphDigest } = await api();
  const query = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "examples/generic-capability/projected/query/conformance-query.json"), "utf8"));
  const authority = query.authorityGraph;
  const sources = {
    capability: { capabilityId: query.capabilityId, rootScenarioId: authority.rootScenarioId },
    scenarios: authority.scenarios,
    transitions: authority.transitions,
    executionAuthorities: authority.executionAuthorities,
    interfaceAuthority: authority.interfaceAuthority
  };
  const first = new SemanticExecutionGraphCompiler().compile(sources);
  const second = new SemanticExecutionGraphCompiler().compile(sources);
  assert.deepEqual(first.graph, second.graph);
  assert.equal(canonicalGraphDigest(first.graph), canonicalGraphDigest(second.graph));
  assert.equal(first.graph.graphType, "sda-semantic-execution-graph.v1");
  assert.ok(first.graph.cells.every((item) => item.execution.protocolRef === "cell-execution-protocol.v1"));
  assert.ok(first.graph.edges.some((item) => item.kind === "return"));
});

test("nested invocation returns only after every reachable branch reaches a terminal scenario", async () => {
  const { SemanticExecutionGraphCompiler } = await api();
  const scenario = (scenarioId, inputContract, outcomeContract, terminal = false) => ({
    scenarioId,
    input: { inputId: `${scenarioId}-input`, contract: { contractId: inputContract } },
    event: { eventId: `${scenarioId}-event`, executionAuthorityId: `${scenarioId}.v1` },
    outcome: { outcomeId: `${scenarioId}-outcome`, contract: { contractId: outcomeContract }, terminal },
    gherkin: {
      given: { semanticRef: `${scenarioId}.given`, text: "input is admitted" },
      when: { semanticRef: `${scenarioId}.when`, text: "the event executes" },
      then: { semanticRef: `${scenarioId}.then`, text: "the outcome is established" }
    },
    name: scenarioId
  });
  const sources = {
    capability: { capabilityId: "nested-terminal-circuit", rootScenarioId: "root" },
    scenarios: [
      scenario("root", "intent.v1", "result.v1", true),
      scenario("boundary", "intent.v1", "result.v1"),
      scenario("close", "result.v1", "result.v1", true)
    ],
    transitions: [{
      transitionId: "boundary-to-close",
      from: { scenarioId: "boundary", outcomeId: "boundary-outcome", contractId: "result.v1" },
      to: { scenarioId: "close", inputId: "close-input", contractId: "result.v1" },
      semanticProgress: "the complete nested circuit closes"
    }],
    executionAuthorities: [
      { id: "root.v1", owningScenarioId: "root", operations: [
        { kind: "invoke-scenario", scenarioId: "boundary" },
        { kind: "invoke-port", portId: "root-close-port" }
      ] },
      { id: "boundary.v1", owningScenarioId: "boundary", operations: [{ kind: "invoke-port", portId: "boundary-port" }] },
      { id: "close.v1", owningScenarioId: "close", operations: [{ kind: "invoke-port", portId: "close-port" }] }
    ],
    interfaceAuthority: {
      interfaceAuthorityType: "consumer-interface-authority.v1",
      contractValidatorCapabilityId: "sda-fixture-contract-validator.v1",
      interfaces: [],
      portBindings: ["boundary-port", "close-port", "root-close-port"].map((portId) => ({
        portId,
        platformCapabilityId: "sda-declarative-value-port.v1",
        configuration: { outcome: { carrierType: "result.v1" } }
      })),
      projectionBindings: []
    }
  };
  const compiled = new SemanticExecutionGraphCompiler().compile(sources);
  const invocationCellId = "cell:mechanic:root.operation.1";
  const decomposition = compiled.graph.decompositions.find((item) => item.parentCellId === invocationCellId);
  assert.deepEqual(decomposition.entryCellIds, ["cell:scenario:boundary"]);
  assert.deepEqual(decomposition.exitCellIds, ["cell:scenario:close"]);
  assert.ok(compiled.graph.edges.some((edge) => edge.kind === "return" &&
    edge.from.cellId === "cell:scenario:close" && edge.to.cellId === invocationCellId));
  const invocationReturn = compiled.graph.edges.find((edge) => edge.kind === "return" &&
    edge.from.cellId === "cell:scenario:close" && edge.to.cellId === invocationCellId);
  assert.equal(invocationReturn.edgeContractId, "semantic-value.v1");
  assert.equal("bindingAuthorityId" in invocationReturn, false);
  assert.ok(!compiled.graph.edges.some((edge) => edge.kind === "return" &&
    edge.from.cellId === "cell:scenario:boundary" && edge.to.cellId === invocationCellId));
});

test("consumer embodiment compiler exposes plan v3 without a second topology builder", async () => {
  const module = await import(pathToFileURL(path.join(REPO_ROOT, "artifacts/tools/dist/consumer-projection/application/consumer-execution-embodiment-compiler.js")).href);
  const query = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "examples/generic-capability/projected/query/conformance-query.node.json"), "utf8"));
  const capability = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "examples/generic-capability/projected/capability.json"), "utf8"));
  const plan = new module.ConsumerExecutionEmbodimentCompiler().compileV3(query, "node", capability);
  assert.equal(plan.executionEmbodimentPlanType, "consumer-execution-embodiment-plan.v3");
  assert.equal(plan.canonicalGraph.graphType, "sda-semantic-execution-graph.v1");
  assert.equal("nodes" in plan, false);
  assert.equal(plan.realizationOverlay.providerBindings.length, plan.canonicalGraph.requiredProviderSlots.length);
});

test("selection executes one declared branch and records the selected edge", async () => {
  const { GraphTokenScheduler, SemanticExecutionGraphValidator, verifyObservedTopology } = await api();
  const root = cell("cell:choose", { variants: ["LEFT", "RIGHT"] });
  const left = cell("cell:left", { terminal: true });
  const right = cell("cell:right", { terminal: true });
  const leftEdge = edge("edge:left", "selection", root, left, { selectsVariant: "LEFT", groupId: "group:choice" });
  const rightEdge = edge("edge:right", "selection", root, right, { selectsVariant: "RIGHT", groupId: "group:choice" });
  const source = graph("selection", root, [root, left, right], [leftEdge, rightEdge], {
    edgeGroups: [{ groupId: "group:choice", kind: "selection", edgeIds: [leftEdge.edgeId, rightEdge.edgeId], policy: "exactly-one", exhaustive: true, exclusive: true }]
  });
  const overlay = await overlayFor(source);
  assert.equal(new SemanticExecutionGraphValidator().validate(source, overlay).disposition, "ADMITTED");
  const providers = {
    "provider:cell:choose": () => ({ outcomeValue: { chosen: "left" }, outcomeVariant: "LEFT" }),
    "provider:cell:left": (input) => ({ outcomeValue: { ...input, result: "left" } }),
    "provider:cell:right": () => ({ outcomeValue: { result: "right" } })
  };
  const result = await new GraphTokenScheduler(source, overlay, { providers }).execute({ request: true });
  assert.equal(result.outcome.result, "left");
  assert.deepEqual(result.cellTestimony.map((item) => item.cellId), ["cell:choose", "cell:left"]);
  assert.deepEqual(result.edgeTestimony.map((item) => item.edgeId), ["edge:left"]);
  assert.equal(verifyObservedTopology(source, result.cellTestimony, result.edgeTestimony).disposition, "CONFORMING");
});

test("EPD timing: cell and edge testimony carry injectable timing and notify an observation sink without changing the observed path", async () => {
  const { GraphTokenScheduler, SemanticExecutionGraphValidator } = await api();
  const root = cell("cell:timed-choose", { altitude: "scenario", variants: ["LEFT", "RIGHT"] });
  const left = cell("cell:timed-left", { altitude: "provider", terminal: true });
  const right = cell("cell:timed-right", { terminal: true });
  const leftEdge = edge("edge:timed:left", "selection", root, left, { selectsVariant: "LEFT", groupId: "group:timed" });
  const rightEdge = edge("edge:timed:right", "selection", root, right, { selectsVariant: "RIGHT", groupId: "group:timed" });
  const source = graph("timed-selection", root, [root, left, right], [leftEdge, rightEdge], {
    edgeGroups: [{ groupId: "group:timed", kind: "selection", edgeIds: [leftEdge.edgeId, rightEdge.edgeId], policy: "exactly-one", exhaustive: true, exclusive: true }]
  });
  const overlay = await overlayFor(source);
  assert.equal(new SemanticExecutionGraphValidator().validate(source, overlay).disposition, "ADMITTED");
  const providers = {
    "provider:cell:timed-choose": () => ({ outcomeValue: { chosen: "left" }, outcomeVariant: "LEFT" }),
    "provider:cell:timed-left": (input) => ({ outcomeValue: { ...input, result: "left" } }),
    "provider:cell:timed-right": () => ({ outcomeValue: { result: "right" } })
  };

  const wall = [
    "2026-09-14T12:00:00.000Z", "2026-09-14T12:00:01.000Z",
    "2026-09-14T12:00:02.000Z", "2026-09-14T12:00:03.000Z",
    "2026-09-14T12:00:04.000Z", "2026-09-14T12:00:05.000Z"
  ];
  const mono = [100.1234, 100.4567, 200.0001, 200.9, 300.5, 301.0];
  let wallIndex = 0;
  let monoIndex = 0;
  const observed = [];
  const timed = await new GraphTokenScheduler(source, overlay, {
    providers,
    now: () => wall[wallIndex++],
    monotonic: () => mono[monoIndex++],
    onTestimony: (entry) => observed.push(entry)
  }).execute({ request: true });

  assert.deepEqual(timed.cellTestimony.map((item) => item.cellId), ["cell:timed-choose", "cell:timed-left"]);
  assert.deepEqual(timed.edgeTestimony.map((item) => item.edgeId), ["edge:timed:left"]);

  assert.equal(timed.cellTestimony[0].startedAt, "2026-09-14T12:00:00.000Z");
  assert.equal(timed.cellTestimony[0].completedAt, "2026-09-14T12:00:01.000Z");
  assert.equal(timed.cellTestimony[0].durationMilliseconds, 0.333);
  assert.equal(timed.edgeTestimony[0].startedAt, "2026-09-14T12:00:02.000Z");
  assert.equal(timed.edgeTestimony[0].completedAt, "2026-09-14T12:00:03.000Z");
  assert.equal(timed.edgeTestimony[0].durationMilliseconds, 0.9);
  assert.equal(timed.cellTestimony[1].startedAt, "2026-09-14T12:00:04.000Z");
  assert.equal(timed.cellTestimony[1].completedAt, "2026-09-14T12:00:05.000Z");
  assert.equal(timed.cellTestimony[1].durationMilliseconds, 0.5);

  assert.deepEqual(observed.map((entry) => entry.testimonyType), [
    "cell-execution-testimony.v1", "edge-execution-testimony.v1", "cell-execution-testimony.v1"
  ]);
  assert.deepEqual(observed.map((entry) => entry.cellAltitude ?? entry.edgeId), ["scenario", "edge:timed:left", "provider"]);
  assert.equal(observed[0], timed.cellTestimony[0]);
  assert.equal(observed[1], timed.edgeTestimony[0]);
  assert.equal(observed[2], timed.cellTestimony[1]);
  for (const entry of observed) assert.equal(Object.isFrozen(entry), true);

  const untimed = await new GraphTokenScheduler(source, overlay, { providers }).execute({ request: true });
  assert.equal(timed.observedPathDigest, untimed.observedPathDigest);
});

test("provider and physical altitude testimony carries only bounded redacted provider evidence", async () => {
  const { GraphTokenScheduler, SemanticExecutionGraphValidator, verifyObservedTopology } = await api();
  const rawEvidence = {
    reachedStage: "response-complete",
    exchangeCount: 1,
    transportDisposition: "completed",
    redactionVerified: true,
    httpStatus: 429,
    authorizationHeader: "Bearer provider-evidence-secret",
    requestBodyText: "provider-evidence-request-body",
    allowedResponseHeaders: { "set-cookie": "provider-evidence-cookie" },
    responseBodyBytes: "cHJvdmlkZXItZXZpZGVuY2UtYm9keQ==",
    credentialName: "provider-evidence-credential"
  };
  const root = cell("cell:evidence-scenario", { altitude: "scenario", kind: "scenario" });
  const mechanic = cell("cell:evidence-mechanic");
  const provider = cell("cell:evidence-provider", { altitude: "provider", kind: "provider" });
  const physical = cell("cell:evidence-physical", { altitude: "physical", kind: "physical", primitiveProfileId: "primitive:evidence", terminal: true });
  const source = graph("provider-evidence", root, [root, mechanic, provider, physical], [
    edge("edge:evidence:scenario-mechanic", "sequence", root, mechanic),
    edge("edge:evidence:mechanic-provider", "sequence", mechanic, provider),
    edge("edge:evidence:provider-physical", "sequence", provider, physical)
  ]);
  const overlay = await overlayFor(source);
  assert.equal(new SemanticExecutionGraphValidator().validate(source, overlay).disposition, "ADMITTED");

  const physicalEvidence = { ...rawEvidence, reachedStage: "connection-admission", exchangeCount: 0, transportDisposition: "denied" };
  const providers = {
    "provider:cell:evidence-scenario": () => ({ outcomeValue: { ...rawEvidence, reachedStage: "scenario-admission", exchangeCount: 4, transportDisposition: "scenario-transport" } }),
    "provider:cell:evidence-mechanic": () => ({ outcomeValue: { ...rawEvidence, reachedStage: "mechanic-admission", exchangeCount: 3, transportDisposition: "mechanic-transport" } }),
    "provider:cell:evidence-provider": () => ({ outcomeValue: rawEvidence }),
    "provider:cell:evidence-physical": async (input, context) => ({ outcomeValue: await context.invokePhysicalEffect("primitive:evidence", input, () => physicalEvidence) })
  };
  const run = (runProviders) => new GraphTokenScheduler(source, overlay, {
    providers: runProviders, now: () => "2026-09-15T00:00:00.000Z", monotonic: () => 0
  }).execute({});
  const result = await run(providers);

  const byId = new Map(result.cellTestimony.map((item) => [item.cellId, item]));
  assert.deepEqual(byId.get(provider.cellId).providerEvidence, {
    reachedStage: "response-complete", exchangeCount: 1, transportDisposition: "completed", redactionVerified: true, httpStatus: 429
  });
  assert.deepEqual(byId.get(physical.cellId).providerEvidence, {
    reachedStage: "connection-admission", exchangeCount: 0, transportDisposition: "denied", redactionVerified: true, httpStatus: 429
  });
  assert.deepEqual(Object.keys(byId.get(provider.cellId).providerEvidence).sort(),
    ["exchangeCount", "httpStatus", "reachedStage", "redactionVerified", "transportDisposition"]);
  assert.equal(Object.hasOwn(byId.get(root.cellId), "providerEvidence"), false);
  assert.equal(Object.hasOwn(byId.get(mechanic.cellId), "providerEvidence"), false);

  const serialized = JSON.stringify(result.cellTestimony);
  for (const leaked of [
    "provider-evidence-secret", "provider-evidence-request-body", "provider-evidence-cookie",
    "cHJvdmlkZXItZXZpZGVuY2UtYm9keQ==", "provider-evidence-credential",
    "authorizationHeader", "requestBodyText", "allowedResponseHeaders", "responseBodyBytes", "set-cookie",
    "scenario-admission", "mechanic-admission"
  ]) {
    assert.equal(serialized.includes(leaked), false, `raw provider evidence '${leaked}' leaked into testimony`);
  }
  assert.equal(verifyObservedTopology(source, result.cellTestimony, result.edgeTestimony).disposition, "CONFORMING");

  const admission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel/schemas"));
  for (const item of result.cellTestimony) {
    const validated = admission.validate(item, "cell-execution-testimony.schema.json");
    assert.equal(validated.valid, true, JSON.stringify(validated.errors));
  }
  assert.equal(admission.validate(
    { ...byId.get(root.cellId), providerEvidence: { reachedStage: "scenario-admission" } },
    "cell-execution-testimony.schema.json"
  ).valid, false);

  const plainResult = await run({
    ...providers,
    "provider:cell:evidence-provider": () => ({ outcomeValue: { carried: true } }),
    "provider:cell:evidence-physical": () => ({ outcomeValue: { carried: true } })
  });
  assert.equal(result.observedPathDigest, plainResult.observedPathDigest);
  assert.deepEqual(
    result.cellTestimony.filter((item) => ["scenario", "mechanic"].includes(item.cellAltitude)),
    plainResult.cellTestimony.filter((item) => ["scenario", "mechanic"].includes(item.cellAltitude))
  );
});

test("a boolean-selection junction routes a truthy carrier independently of its domain disposition", async () => {
  const { GraphTokenScheduler, SemanticExecutionGraphValidator } = await api();
  const predicate = cell("cell:boolean-object-predicate", {
    kind: "junction",
    authorityId: "junction:boolean-selection.v1",
    slot: false,
    variants: ["TRUE", "FALSE"]
  });
  const truthy = cell("cell:boolean-object-truthy", { terminal: true });
  const falsey = cell("cell:boolean-object-falsey", { terminal: true });
  const trueEdge = edge("edge:boolean-object:true", "selection", predicate, truthy, {
    selectsVariant: "TRUE", groupId: "group:boolean-object"
  });
  const falseEdge = edge("edge:boolean-object:false", "selection", predicate, falsey, {
    selectsVariant: "FALSE", groupId: "group:boolean-object"
  });
  const source = graph("boolean-object-selection", predicate, [predicate, truthy, falsey], [trueEdge, falseEdge], {
    edgeGroups: [{
      groupId: "group:boolean-object",
      kind: "selection",
      edgeIds: [trueEdge.edgeId, falseEdge.edgeId],
      policy: "exactly-one",
      exhaustive: true,
      exclusive: true,
      defaultEdgeId: falseEdge.edgeId
    }]
  });
  const overlay = await overlayFor(source);
  assert.equal(new SemanticExecutionGraphValidator().validate(source, overlay).disposition, "ADMITTED");
  const input = { disposition: "HOLD", findings: [{ code: "missing-input" }] };
  const result = await new GraphTokenScheduler(source, overlay, {
    providers: {
      "provider:cell:boolean-object-truthy": (value) => ({ outcomeValue: { selected: "truthy", value } }),
      "provider:cell:boolean-object-falsey": (value) => ({ outcomeValue: { selected: "falsey", value } })
    }
  }).execute(input);
  assert.equal(result.outcome.selected, "truthy");
  assert.deepEqual(result.edgeTestimony.map((item) => item.edgeId), [trueEdge.edgeId]);
});

test("diagram/data projections and reverse lineage come only from graph authority", async () => {
  const { graphProjectionData, renderExecutionGraphMermaid, reverseExecutionLineage } = await api();
  const parent = cell("cell:scenario", { altitude: "scenario", kind: "scenario", slot: false, terminal: true });
  const provider = cell("cell:provider", { altitude: "provider", parentCellId: parent.cellId });
  const physical = cell("cell:physical-lineage", { altitude: "physical", kind: "physical", primitiveProfileId: "primitive:lineage", parentCellId: provider.cellId });
  const returned = edge("edge:lineage-return", "return", physical, parent);
  const source = graph("lineage", parent, [parent, provider, physical], [
    edge("edge:provider-to-physical", "sequence", provider, physical),
    returned
  ], {
    decompositions: [{ parentCellId: parent.cellId, entryCellIds: [provider.cellId], exitCellIds: [physical.cellId], returnBindingAuthorityId: "binding:lineage-return" }]
  });
  const mermaid = renderExecutionGraphMermaid(source);
  assert.match(mermaid, /flowchart TD/);
  assert.match(mermaid, /edge:provider-to-physical/);
  assert.deepEqual(graphProjectionData(source).routes.map((item) => item.edgeId), ["edge:lineage-return", "edge:provider-to-physical"]);
  assert.deepEqual(reverseExecutionLineage(source, physical.cellId), [physical.cellId, provider.cellId, parent.cellId]);
});

test("broadcast and all-required join wait for three named legs", async () => {
  const { GraphTokenScheduler, SemanticExecutionGraphValidator } = await api();
  const root = cell("cell:broadcast");
  const a = cell("cell:a");
  const b = cell("cell:b");
  const c = cell("cell:c");
  const join = cell("cell:join", { terminal: true, cardinality: "named-product" });
  const broadcastEdges = [a, b, c].map((target) => edge(`edge:broadcast:${target.cellId}`, "broadcast", root, target, { groupId: "group:broadcast" }));
  const joinEdges = [[a, "a"], [b, "b"], [c, "c"]].map(([from, slot]) => edge(`edge:join:${slot}`, "join", from, join, { groupId: "group:join", joinSlotId: slot, bindingAuthorityId: `binding:join:${slot}` }));
  const source = graph("fanout-join", root, [root, a, b, c, join], [...broadcastEdges, ...joinEdges], {
    edgeGroups: [
      { groupId: "group:broadcast", kind: "broadcast", edgeIds: broadcastEdges.map((item) => item.edgeId), policy: "all" },
      { groupId: "group:join", kind: "join", edgeIds: joinEdges.map((item) => item.edgeId), policy: "all-required", joinCellId: join.cellId, requiredSlotIds: ["a", "b", "c"] }
    ]
  });
  const overlay = await overlayFor(source);
  assert.equal(new SemanticExecutionGraphValidator().validate(source, overlay).disposition, "ADMITTED");
  const providers = Object.fromEntries(source.cells.map((item) => [`provider:${item.cellId}`, (input) => ({ outcomeValue: item.cellId === join.cellId ? input : item.cellId })]));
  const result = await new GraphTokenScheduler(source, overlay, {
    providers,
    projectBinding: async (bindingAuthorityId, value) => `${bindingAuthorityId}:${value}`
  }).execute("start");
  assert.deepEqual(result.outcome, {
    a: "binding:join:a:cell:a",
    b: "binding:join:b:cell:b",
    c: "binding:join:c:cell:c"
  });
  assert.equal(result.edgeTestimony.filter((item) => item.admissionDisposition === "buffered").length, 2);
});

test("first-admitted join continues once and cancels later legs", async () => {
  const { GraphTokenScheduler, SemanticExecutionGraphValidator } = await api();
  const root = cell("cell:first-broadcast");
  const fast = cell("cell:fast");
  const slow = cell("cell:slow");
  const joined = cell("cell:first-joined", { terminal: true });
  const broadcastEdges = [fast, slow].map((target) => edge(`edge:first:${target.cellId}`, "broadcast", root, target, { groupId: "group:first-broadcast" }));
  const joinEdges = [[fast, "fast"], [slow, "slow"]].map(([from, slot]) => edge(`edge:first-join:${slot}`, "join", from, joined, { groupId: "group:first-join", joinSlotId: slot }));
  const source = graph("first-admitted", root, [root, fast, slow, joined], [...broadcastEdges, ...joinEdges], {
    edgeGroups: [
      { groupId: "group:first-broadcast", kind: "broadcast", edgeIds: broadcastEdges.map((item) => item.edgeId), policy: "all" },
      { groupId: "group:first-join", kind: "join", edgeIds: joinEdges.map((item) => item.edgeId), policy: "first-admitted", joinCellId: joined.cellId, requiredSlotIds: [] }
    ]
  });
  const overlay = await overlayFor(source);
  assert.equal(new SemanticExecutionGraphValidator().validate(source, overlay).disposition, "ADMITTED");
  const providers = Object.fromEntries(source.cells.map((item) => [`provider:${item.cellId}`, (input) => ({ outcomeValue: item.cellId === joined.cellId ? input : item.cellId })]));
  const result = await new GraphTokenScheduler(source, overlay, { providers }).execute("start");
  assert.deepEqual(result.outcome, { fast: "cell:fast" });
  assert.equal(result.cellTestimony.filter((item) => item.cellId === joined.cellId).length, 1);
  assert.equal(result.edgeTestimony.find((item) => item.edgeId === "edge:first-join:slow").admissionDisposition, "cancelled");
});

test("nested decomposition returns through the declared parent outcome", async () => {
  const { GraphTokenScheduler, SemanticExecutionGraphValidator } = await api();
  const parent = cell("cell:parent", { altitude: "scenario", kind: "scenario", slot: false, terminal: true });
  const child = cell("cell:child", { parentCellId: parent.cellId });
  const returned = edge("edge:return", "return", child, parent);
  const source = graph("nested", parent, [parent, child], [returned], {
    decompositions: [{ parentCellId: parent.cellId, entryCellIds: [child.cellId], exitCellIds: [child.cellId], returnBindingAuthorityId: "binding:return" }]
  });
  const overlay = await overlayFor(source);
  assert.equal(new SemanticExecutionGraphValidator().validate(source, overlay).disposition, "ADMITTED");
  const result = await new GraphTokenScheduler(source, overlay, { providers: { "provider:cell:child": (input) => ({ outcomeValue: { ...input, nested: true } }) } }).execute({ value: 1 });
  assert.deepEqual(result.outcome, { value: 1, nested: true });
  assert.deepEqual(result.cellTestimony.map((item) => item.cellId), [child.cellId, parent.cellId]);
});

test("projected Node execution admits only the declared configless identity mechanic", async () => {
  const { canonicalGraphDigest } = await api();
  const { platformMechanics } = await import(pathToFileURL(path.join(
    REPO_ROOT,
    "languages/typescript/runtimes/node/admitted-consumer-platform.mjs"
  )).href);
  const execute = async (authorityId) => {
    const identity = cell("cell:configless-identity", {
      authorityId,
      terminal: true,
      variants: ["VALUE"]
    });
    const source = graph("configless-identity", identity, [identity], []);
    const overlay = await overlayFor(source);
    const valueSchema = { $id: "https://fixtures.scenario-driven.io/value.v1.schema.json" };
    const plan = {
      executionEmbodimentPlanType: "consumer-execution-embodiment-plan.v3",
      canonicalGraphDigest: canonicalGraphDigest(source),
      canonicalGraph: source,
      realizationOverlay: overlay,
      bindingAuthorities: [],
      contractCatalog: {
        authorityType: "consumer-contract-authorities.v1",
        contracts: {
          "value.v1": {
            schemaRef: "value.schema.json",
            schemaDigest: crypto.createHash("sha256").update(JSON.stringify(valueSchema)).digest("hex"),
            schema: valueSchema
          }
        }
      }
    };
    return platformMechanics.invokeScenario({
      bindingUrl: pathToFileURL(path.join(REPO_ROOT, "examples/generic-capability/application-binding.json")).href,
      plan
    }, { identity: "preserved" });
  };

  const result = await execute("mechanic:identity.v1");
  assert.equal(result.disposition, "terminated");
  assert.deepEqual(result.outcome, { identity: "preserved" });
  const undeclared = await execute("mechanic:undeclared-configless.v1");
  assert.equal(undeclared.disposition, "failed");
  assert.match(undeclared.outcome.message, /UNDECLARED_EXECUTION_MECHANIC/);
});

test("a decomposed transformation retains its entering carrier as lexical input", async () => {
  const { GraphTokenScheduler, SemanticExecutionGraphValidator } = await api();
  const transformation = cell("cell:lexical-transformation", { altitude: "scenario", kind: "scenario", slot: false, terminal: true });
  const precedingLeaf = cell("cell:lexical-preceding-leaf", { parentCellId: transformation.cellId });
  const finalExpression = cell("cell:lexical-final-expression", { parentCellId: transformation.cellId });
  const sequence = edge("edge:lexical-sequence", "sequence", precedingLeaf, finalExpression);
  const returned = edge("edge:lexical-return", "return", finalExpression, transformation);
  const source = graph("decomposed-transformation-lexical-input", transformation, [transformation, precedingLeaf, finalExpression], [sequence, returned], {
    decompositions: [{
      parentCellId: transformation.cellId,
      entryCellIds: [precedingLeaf.cellId],
      exitCellIds: [finalExpression.cellId],
      returnBindingAuthorityId: "binding:lexical-return"
    }]
  });
  const overlay = await overlayFor(source);
  assert.equal(new SemanticExecutionGraphValidator().validate(source, overlay).disposition, "ADMITTED");
  const result = await new GraphTokenScheduler(source, overlay, {
    providers: {
      "provider:cell:lexical-preceding-leaf": () => ({ outcomeValue: false }),
      "provider:cell:lexical-final-expression": (input, context) => ({
        outcomeValue: { enteringCarrier: context.decompositionInput, precedingLeafOutcome: input }
      })
    }
  }).execute({ scenarioId: "preserved" });
  assert.deepEqual(result.outcome, {
    enteringCarrier: { scenarioId: "preserved" },
    precedingLeafOutcome: false
  });
});

test("a decomposed transformation parent executes once against its admitted entering carrier", async () => {
  const { GraphTokenScheduler, SemanticExecutionGraphValidator } = await api();
  const transformation = cell("cell:bound-transformation", {
    authorityId: "operation:sda-authority-transformation-port.v1",
    terminal: true
  });
  const testimonyLeaf = cell("cell:bound-transformation-testimony", { parentCellId: transformation.cellId });
  const returned = edge("edge:bound-transformation-return", "return", testimonyLeaf, transformation);
  const source = graph("decomposed-bound-transformation", transformation, [transformation, testimonyLeaf], [returned], {
    decompositions: [{
      parentCellId: transformation.cellId,
      entryCellIds: [testimonyLeaf.cellId],
      exitCellIds: [testimonyLeaf.cellId],
      returnBindingAuthorityId: "binding:bound-transformation-return"
    }]
  });
  const overlay = await overlayFor(source);
  assert.equal(new SemanticExecutionGraphValidator().validate(source, overlay).disposition, "ADMITTED");
  let parentExecutions = 0;
  const enteringCarrier = { observedFacts: [{ semanticIdentity: "interfaces.authority.json" }] };
  const result = await new GraphTokenScheduler(source, overlay, {
    providers: {
      "provider:cell:bound-transformation-testimony": () => ({ outcomeValue: "partial-child-value" }),
      "provider:cell:bound-transformation": (input) => {
        parentExecutions += 1;
        return { outcomeValue: { enteringCarrier: input, projected: true } };
      }
    }
  }).execute(enteringCarrier);
  assert.equal(parentExecutions, 1);
  assert.deepEqual(result.outcome, { enteringCarrier, projected: true });
  assert.deepEqual(result.cellTestimony.map((item) => item.cellId), [testimonyLeaf.cellId, transformation.cellId]);
});

test("a recurrence inside a decomposed branch rejoins sibling carriers at the enclosing execution scope", async () => {
  const { GraphTokenScheduler, SemanticExecutionGraphValidator } = await api();
  const root = cell("cell:scope-root");
  const conformance = cell("cell:scope-conformance", { altitude: "scenario", kind: "scenario", slot: false });
  const loop = cell("cell:scope-loop", { parentCellId: conformance.cellId, variants: ["CONTINUE", "STOP"] });
  const conformanceDone = cell("cell:scope-conformance-done", { parentCellId: conformance.cellId });
  const review = cell("cell:scope-review");
  const joined = cell("cell:scope-joined", { terminal: true, cardinality: "named-product" });
  const broadcastEdges = [conformance, review].map((target) => edge(
    `edge:scope-broadcast:${target.cellId}`,
    "broadcast",
    root,
    target,
    { groupId: "group:scope-broadcast" }
  ));
  const recur = edge("edge:scope-recur", "recurrence", loop, loop, {
    selectsVariant: "CONTINUE",
    groupId: "group:scope-recur",
    recurrenceAuthorityId: "recurrence:scope-loop"
  });
  const stop = edge("edge:scope-stop", "selection", loop, conformanceDone, {
    selectsVariant: "STOP",
    groupId: "group:scope-stop"
  });
  const returned = edge("edge:scope-return", "return", conformanceDone, conformance);
  const joinEdges = [
    edge("edge:scope-join:findings", "join", conformance, joined, {
      groupId: "group:scope-join", joinSlotId: "findings"
    }),
    edge("edge:scope-join:review", "join", review, joined, {
      groupId: "group:scope-join", joinSlotId: "review"
    })
  ];
  const source = graph(
    "decomposed-recurrence-rejoin",
    root,
    [root, conformance, loop, conformanceDone, review, joined],
    [...broadcastEdges, recur, stop, returned, ...joinEdges],
    {
      decompositions: [{
        parentCellId: conformance.cellId,
        entryCellIds: [loop.cellId],
        exitCellIds: [conformanceDone.cellId],
        returnBindingAuthorityId: "binding:scope-return"
      }],
      edgeGroups: [
        { groupId: "group:scope-broadcast", kind: "broadcast", edgeIds: broadcastEdges.map((item) => item.edgeId), policy: "all" },
        { groupId: "group:scope-recur", kind: "recurrence", edgeIds: [recur.edgeId], policy: "bounded" },
        { groupId: "group:scope-stop", kind: "selection", edgeIds: [stop.edgeId], policy: "exactly-one", exhaustive: true, exclusive: true },
        { groupId: "group:scope-join", kind: "join", edgeIds: joinEdges.map((item) => item.edgeId), policy: "all-required", joinCellId: joined.cellId, requiredSlotIds: ["findings", "review"] }
      ],
      recurrenceAuthorities: [{
        recurrenceAuthorityId: "recurrence:scope-loop",
        continuationVariant: "CONTINUE",
        stopVariant: "STOP",
        maximumIterations: 2,
        cancellationPolicy: "immediate",
        authorityDigest: D
      }]
    }
  );
  const overlay = await overlayFor(source);
  assert.equal(new SemanticExecutionGraphValidator().validate(source, overlay).disposition, "ADMITTED");
  const providers = {
    "provider:cell:scope-root": (input) => input,
    "provider:cell:scope-loop": (input) => ({
      outcomeValue: { ...input, pass: (input.pass ?? 0) + 1 },
      outcomeVariant: input.pass ? "STOP" : "CONTINUE"
    }),
    "provider:cell:scope-conformance-done": () => ({ outcomeValue: { findings: [] } }),
    "provider:cell:scope-review": () => ({ outcomeValue: { review: "AGREE" } }),
    "provider:cell:scope-joined": (input) => input
  };
  const result = await new GraphTokenScheduler(source, overlay, { providers }).execute({ pass: 0 });
  assert.deepEqual(result.outcome, { findings: { findings: [] }, review: { review: "AGREE" } });
  assert.equal(result.edgeTestimony.find((item) => item.edgeId === "edge:scope-join:findings").iterationId, undefined);
  assert.equal(result.edgeTestimony.find((item) => item.edgeId === "edge:scope-join:review").iterationId, undefined);
});

test("bounded recurrence repeats only through its admitted recurrence edge", async () => {
  const { GraphTokenScheduler, SemanticExecutionGraphValidator } = await api();
  const loop = cell("cell:loop", { variants: ["CONTINUE", "STOP"] });
  const done = cell("cell:done", { terminal: true });
  const recur = edge("edge:recur", "recurrence", loop, loop, { selectsVariant: "CONTINUE", groupId: "group:recur", recurrenceAuthorityId: "recurrence:loop" });
  const stop = edge("edge:stop", "selection", loop, done, { selectsVariant: "STOP", groupId: "group:stop" });
  const source = graph("recurrence", loop, [loop, done], [recur, stop], {
    edgeGroups: [
      { groupId: "group:recur", kind: "recurrence", edgeIds: [recur.edgeId], policy: "bounded" },
      { groupId: "group:stop", kind: "selection", edgeIds: [stop.edgeId], policy: "exactly-one", exhaustive: true, exclusive: true }
    ],
    recurrenceAuthorities: [{ recurrenceAuthorityId: "recurrence:loop", continuationVariant: "CONTINUE", stopVariant: "STOP", maximumIterations: 3, cancellationPolicy: "immediate", authorityDigest: D }]
  });
  const overlay = await overlayFor(source);
  assert.equal(new SemanticExecutionGraphValidator().validate(source, overlay).disposition, "ADMITTED");
  const providers = {
    "provider:cell:loop": (input) => ({ outcomeValue: { count: input.count + 1 }, outcomeVariant: input.count < 2 ? "CONTINUE" : "STOP" }),
    "provider:cell:done": (input) => input
  };
  const result = await new GraphTokenScheduler(source, overlay, { providers }).execute({ count: 0 });
  assert.equal(result.outcome.count, 3);
  assert.equal(result.edgeTestimony.filter((item) => item.edgeId === recur.edgeId).length, 2);
  await assert.rejects(() => new GraphTokenScheduler(source, overlay, {
    providers: { ...providers, "provider:cell:loop": (input) => ({ outcomeValue: { count: input.count + 1 }, outcomeVariant: "CONTINUE" }) }
  }).execute({ count: 0 }), /RECURRENCE_BOUND_EXCEEDED/);
});

test("recurrence consumes a declared input budget and admits every declared continuation variant", async () => {
  const { GraphTokenScheduler, SemanticExecutionGraphValidator } = await api();
  const loop = cell("cell:budgeted-loop", { variants: ["RETRY", "REGENERATE", "STOP"] });
  const done = cell("cell:budgeted-done", { terminal: true });
  const retry = edge("edge:budgeted-retry", "recurrence", loop, loop, {
    selectsVariant: "RETRY", groupId: "group:budgeted", recurrenceAuthorityId: "recurrence:budgeted"
  });
  const regenerate = edge("edge:budgeted-regenerate", "recurrence", loop, loop, {
    selectsVariant: "REGENERATE", groupId: "group:budgeted", recurrenceAuthorityId: "recurrence:budgeted"
  });
  const stop = edge("edge:budgeted-stop", "selection", loop, done, { selectsVariant: "STOP", groupId: "group:budgeted-stop" });
  const source = graph("budgeted-recurrence", loop, [loop, done], [retry, regenerate, stop], {
    edgeGroups: [
      { groupId: "group:budgeted", kind: "recurrence", edgeIds: [retry.edgeId, regenerate.edgeId], policy: "bounded" },
      { groupId: "group:budgeted-stop", kind: "selection", edgeIds: [stop.edgeId], policy: "exactly-one", exhaustive: true, exclusive: true }
    ],
    recurrenceAuthorities: [{
      recurrenceAuthorityId: "recurrence:budgeted", continuationVariant: "RETRY", continuationVariants: ["RETRY", "REGENERATE"],
      stopVariant: "STOP", maximumIterations: 10, budgetContractId: "request.v1", budgetValuePath: "/attemptBudget",
      cancellationPolicy: "immediate", authorityDigest: D
    }]
  });
  const overlay = await overlayFor(source);
  assert.equal(new SemanticExecutionGraphValidator().validate(source, overlay).disposition, "ADMITTED");
  await assert.rejects(() => new GraphTokenScheduler(source, overlay, {
    providers: {
      "provider:cell:budgeted-loop": (input) => ({ outcomeValue: input, outcomeVariant: input.count++ % 2 ? "REGENERATE" : "RETRY" }),
      "provider:cell:budgeted-done": (input) => input
    }
  }).execute({ attemptBudget: 2, count: 0 }), /RECURRENCE_BOUND_EXCEEDED/);

  const mismatched = structuredClone(source);
  mismatched.edges.find((item) => item.edgeId === regenerate.edgeId).selectsVariant = "UNDECLARED";
  const findingCodes = new SemanticExecutionGraphValidator().validate(mismatched).findings.map((item) => item.code);
  assert.ok(findingCodes.includes("RECURRENCE_CONTINUATION_VARIANT_MISMATCH"));
});

test("for-each folds a dynamic collection through one bound body provider", async () => {
  const { GraphTokenScheduler, SemanticExecutionGraphValidator } = await api();
  const fold = cell("cell:for-each", {
    authorityId: "operation:for-each",
    variants: ["SUCCESS", "FAILURE"],
    inputContract: "request.v1",
    outcomeContract: "results.v1"
  });
  fold.execution.configuration = {
    collectionContractId: "cases.v1",
    collectionValuePath: "/cases",
    elementContractId: "case.v1",
    bodyCapabilityId: "sda-memory-scenario-loader.v1",
    maximumIterations: 10
  };
  const done = cell("cell:for-each:done", { terminal: true, inputContract: "results.v1", outcomeContract: "results.v1" });
  const source = graph("for-each", fold, [fold, done], [
    edge("edge:for-each:done", "sequence", fold, done, { selectsVariant: "SUCCESS" })
  ]);
  source.requiredProviderSlots = source.requiredProviderSlots.map((slot) =>
    slot.cellId === fold.cellId ? { ...slot, mechanicId: "sda-memory-scenario-loader.v1" } : slot);
  const overlay = await overlayFor(source, { [fold.cellId]: "provider:fold-body" });
  assert.equal(new SemanticExecutionGraphValidator().validate(source, overlay).disposition, "ADMITTED");

  const calls = [];
  const providers = {
    "provider:fold-body": async (element, context) => {
      calls.push({ element, index: context.foldIndex });
      return { outcomeValue: { doubled: element.value * 2 } };
    },
    "provider:cell:for-each:done": (input) => input
  };
  const result = await new GraphTokenScheduler(source, overlay, { providers }).execute({ cases: [{ value: 1 }, { value: 2 }, { value: 3 }] });
  assert.equal(result.disposition, "completed");
  assert.deepEqual(result.outcome, [{ doubled: 2 }, { doubled: 4 }, { doubled: 6 }]);
  assert.deepEqual(calls.map((call) => call.index), [0, 1, 2]);

  await assert.rejects(
    () => new GraphTokenScheduler(source, overlay, { providers }).execute({ cases: new Array(11).fill({ value: 1 }) }),
    /FOR_EACH_BOUND_EXCEEDED/
  );
  const rejected = await new GraphTokenScheduler(source, overlay, { providers }).execute({ cases: "not-an-array" });
  assert.equal(rejected.disposition, "failed");
  assert.equal(rejected.outcome.code, "FOR_EACH_COLLECTION_REJECTED");
});

test("for-each parity fixture folds the case set with cross-target observed path parity", async () => {
  const { GraphTokenScheduler } = await api();
  const fixture = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"), "utf8"));
  const providers = {
    "provider:parity.fold:body": (element) => ({ outcomeValue: { caseId: element.caseId, actual: element.actual, expected: element.expected } }),
    "provider:parity.compare": (results) => ({
      outcomeValue: { passed: results.every((item) => JSON.stringify(item.actual) === JSON.stringify(item.expected)), cases: results.map((item) => item.caseId) }
    })
  };
  const result = await new GraphTokenScheduler(fixture.plan.canonicalGraph, fixture.plan.realizationOverlay, {
    providers, rootExecutionId: fixture.rootExecutionId
  }).execute(fixture.input);
  assert.equal(result.disposition, fixture.expected.disposition);
  assert.deepEqual(result.outcome, fixture.expected.outcome);
  assert.equal(result.observedPathDigest, fixture.expected.observedPathDigest);
  assert.deepEqual(result.cellTestimony.map((item) => item.cellId), fixture.expected.selectedCellIds);
  assert.deepEqual(result.edgeTestimony.map((item) => item.edgeId), fixture.expected.selectedEdgeIds);
});

test("cross-target graph compilation reproduces the canonical graph digest", async () => {
  const { SemanticExecutionGraphCompiler, canonicalGraphDigest } = await api();
  const fixture = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "conformance/execution-graph/fixtures/graph-compilation.sources.json"), "utf8"));
  const compiled = new SemanticExecutionGraphCompiler().compile(fixture.sources);
  assert.equal(canonicalGraphDigest(compiled.graph), fixture.expectedGraphDigest);
  assert.equal(compiled.graph.cells.length, fixture.expectedCellCount);
  assert.equal(compiled.graph.edges.length, fixture.expectedEdgeCount);
  assert.ok(compiled.graph.cells.every((cell) => !Object.hasOwn(cell.outcome, "variantClassifications")));
});

test("nested scenario root is the executing scenario's input while own-scope root stays the invocation input", async () => {
  const { SemanticExecutionGraphCompiler, GraphTokenScheduler, canonicalGraphDigest } = await api();
  const fixture = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "conformance/execution-graph/fixtures/graph-compilation-root-scope.sources.json"), "utf8"));
  const compiled = new SemanticExecutionGraphCompiler().compile(fixture.sources);
  assert.equal(canonicalGraphDigest(compiled.graph), fixture.expectedGraphDigest);
  assert.equal(compiled.graph.cells.length, fixture.expectedCellCount);
  assert.equal(compiled.graph.edges.length, fixture.expectedEdgeCount);

  const overlayPath = path.join(REPO_ROOT, "languages/typescript/runtimes/node/semantic-execution-graph-overlay-provider.mjs");
  const { buildSemanticExecutionGraphOverlay } = await import(pathToFileURL(overlayPath).href);
  const mechanicPath = path.join(REPO_ROOT, "languages/typescript/runtimes/node/semantic-execution-graph-mechanic-provider.mjs");
  const { createMechanicProvider } = await import(pathToFileURL(mechanicPath).href);
  const overlay = buildSemanticExecutionGraphOverlay(
    {
      targetId: "node",
      bindings: [...new Set(compiled.graph.requiredProviderSlots.map((slot) => slot.mechanicId))].map((mechanicId) => ({
        mechanicId,
        providerProfileId: "provider:root-scope",
        providerProfileDigest: `sha256:${"0".repeat(64)}`,
        implementationRef: "fixture-provider"
      }))
    },
    { canonicalGraph: compiled.graph, canonicalGraphDigest: canonicalGraphDigest(compiled.graph) }
  );

  const result = await new GraphTokenScheduler(compiled.graph, overlay, {
    providers: { "provider:root-scope": createMechanicProvider() },
    rootExecutionId: fixture.execution.rootExecutionId
  }).execute(fixture.execution.input);

  assert.equal(result.disposition, "completed");
  assert.deepEqual(result.outcome, fixture.execution.expectedOutcome);
  assert.equal(result.observedPathDigest, fixture.execution.expectedObservedPathDigest);
  assert.ok(result.cellTestimony.some((item) => item.cellId === "cell:scenario:child"));
});

test("declared outcome variant classifications match the shared compilation fixture", async () => {
  const { SemanticExecutionGraphCompiler, canonicalGraphDigest } = await api();
  const fixture = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "conformance/execution-graph/fixtures/graph-compilation-classification.sources.json"), "utf8"));
  const compiled = new SemanticExecutionGraphCompiler().compile(fixture.sources);
  assert.equal(canonicalGraphDigest(compiled.graph), "sha256:cf65fdf61a6bd84ec40722faa8e1117f41a84d033dbcdb5405d2fbd50accdd41");
  assert.equal(compiled.graph.cells.length, 15);
  assert.equal(compiled.graph.edges.length, 16);
  const classified = compiled.graph.cells.filter((item) => Object.hasOwn(item.outcome, "variantClassifications"));
  assert.equal(classified.length, 2);
  const byCellId = new Map(classified.map((item) => [item.cellId, item.outcome.variantClassifications]));
  assert.deepEqual(byCellId.get("cell:scenario:root"), { SUCCESS: "success", FAILURE: "failure" });
  assert.deepEqual(byCellId.get("cell:mechanic:root.fold"), { SUCCESS: "success", FAILURE: "failure", CANCELLED: "failure" });
});

test("declared outcome variant classifications reach scenario and operation cell testimony", async () => {
  const { SemanticExecutionGraphCompiler, GraphTokenScheduler, SemanticExecutionGraphValidator } = await api();
  const sources = {
    capability: { capabilityId: "classified-outcome", rootScenarioId: "root" },
    scenarios: [{
      scenarioId: "root",
      input: { inputId: "root-input", contract: { contractId: "intent.v1" } },
      event: { eventId: "root-event", executionAuthorityId: "root.v1" },
      outcome: { outcomeId: "root-outcome", contract: { contractId: "result.v1" }, terminal: true }
    }],
    transitions: [],
    executionAuthorities: [{
      id: "root.v1",
      owningScenarioId: "root",
      operations: [{
        kind: "invoke-port",
        portId: "root-port",
        outcomeVariants: ["SUCCESS", { variantId: "PROVIDER_UNAVAILABLE", classification: "failure" }]
      }]
    }],
    interfaceAuthority: {
      interfaceAuthorityType: "consumer-interface-authority.v1",
      portBindings: [{
        portId: "root-port",
        platformCapabilityId: "sda-declarative-value-port.v1",
        configuration: { outcome: { carrierType: "result.v1" } }
      }]
    },
    scenarioOutcomes: [{
      scenarioId: "root",
      variants: ["SUCCESS", { variantId: "PROVIDER_UNAVAILABLE", classification: "failure" }]
    }]
  };
  const compiled = new SemanticExecutionGraphCompiler().compile(sources);
  const scenarioCell = compiled.graph.cells.find((item) => item.cellId === "cell:scenario:root");
  const operationCell = compiled.graph.cells.find((item) => item.cellId === "cell:mechanic:root.operation.1");
  assert.deepEqual(scenarioCell.outcome.variantClassifications, { PROVIDER_UNAVAILABLE: "failure" });
  assert.deepEqual(operationCell.outcome.variantClassifications, { PROVIDER_UNAVAILABLE: "failure" });
  const admission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel/schemas"));
  assert.equal(admission.validate(compiled.graph, "semantic-execution-graph.schema.json").valid, true);

  const overlay = await overlayFor(compiled.graph);
  assert.equal(new SemanticExecutionGraphValidator().validate(compiled.graph, overlay).disposition, "ADMITTED");
  const providers = {
    "provider:cell:mechanic:root.operation.1": () => ({
      outcomeValue: { outcomeVariant: "PROVIDER_UNAVAILABLE", code: "transport-denied" },
      outcomeVariant: "PROVIDER_UNAVAILABLE",
      disposition: "completed"
    })
  };
  const result = await new GraphTokenScheduler(compiled.graph, overlay, { providers }).execute({ request: true });
  const testimonyByCell = new Map(result.cellTestimony.map((item) => [item.cellId, item]));
  const operationTestimony = testimonyByCell.get("cell:mechanic:root.operation.1");
  const scenarioTestimony = testimonyByCell.get("cell:scenario:root");
  assert.equal(operationTestimony.outcomeVariant, "PROVIDER_UNAVAILABLE");
  assert.equal(operationTestimony.disposition, "completed");
  assert.equal(operationTestimony.outcomeClassification, "failure");
  assert.equal(scenarioTestimony.outcomeVariant, "PROVIDER_UNAVAILABLE");
  assert.equal(scenarioTestimony.disposition, "completed");
  assert.equal(scenarioTestimony.outcomeClassification, "failure");
  for (const item of result.cellTestimony) {
    const validated = admission.validate(item, "cell-execution-testimony.schema.json");
    assert.equal(validated.valid, true, JSON.stringify(validated.errors));
  }
});

test("cell and edge testimony carry the declared semantic address and display entry", async () => {
  const { SemanticExecutionGraphCompiler, GraphTokenScheduler, SemanticExecutionGraphValidator } = await api();
  const sources = {
    capability: { capabilityId: "addressed-outcome", rootScenarioId: "root" },
    scenarios: [{
      scenarioId: "root",
      input: { inputId: "root-input", contract: { contractId: "intent.v1" } },
      event: { eventId: "root-event", executionAuthorityId: "root.v1" },
      outcome: { outcomeId: "root-outcome", contract: { contractId: "result.v1" }, terminal: true }
    }],
    transitions: [],
    executionAuthorities: [{
      id: "root.v1",
      owningScenarioId: "root",
      operations: [{
        kind: "invoke-port",
        portId: "root-port",
        outcomeVariants: ["SUCCESS", { variantId: "PROVIDER_UNAVAILABLE", classification: "failure" }]
      }]
    }],
    interfaceAuthority: {
      interfaceAuthorityType: "consumer-interface-authority.v1",
      portBindings: [{
        portId: "root-port",
        platformCapabilityId: "sda-declarative-value-port.v1",
        configuration: { outcome: { carrierType: "result.v1" } }
      }]
    },
    scenarioOutcomes: [{
      scenarioId: "root",
      variants: ["SUCCESS", { variantId: "PROVIDER_UNAVAILABLE", classification: "failure" }]
    }]
  };
  const compiled = new SemanticExecutionGraphCompiler().compile(sources);
  const overlay = await overlayFor(compiled.graph);
  assert.equal(new SemanticExecutionGraphValidator().validate(compiled.graph, overlay).disposition, "ADMITTED");
  const admission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel/schemas"));
  const cellById = new Map(compiled.graph.cells.map((item) => [item.cellId, item]));

  const declined = await new GraphTokenScheduler(compiled.graph, overlay, {
    providers: {
      "provider:cell:mechanic:root.operation.1": () => ({
        outcomeValue: { outcomeVariant: "PROVIDER_UNAVAILABLE", code: "transport-denied" },
        outcomeVariant: "PROVIDER_UNAVAILABLE",
        disposition: "completed"
      })
    }
  }).execute({ request: true });
  for (const testimony of declined.cellTestimony) {
    const cell = cellById.get(testimony.cellId);
    assert.equal(testimony.semanticAddress, cell.semanticAddress);
    assert.deepEqual(testimony.display, {
      entry: { status: "failed", text: cell.semanticAddress }
    });
    const validated = admission.validate(testimony, "cell-execution-testimony.schema.json");
    assert.equal(validated.valid, true, JSON.stringify(validated.errors));
  }
  const operationTestimony = declined.cellTestimony.find((item) => item.cellId === "cell:mechanic:root.operation.1");
  assert.equal(operationTestimony.display.entry.status, "failed");
  assert.equal(operationTestimony.outcomeClassification, "failure");
  assert.equal(operationTestimony.disposition, "completed");
  for (const testimony of declined.edgeTestimony) {
    const destination = cellById.get(testimony.destinationCellId);
    assert.equal(testimony.semanticAddress, destination.semanticAddress);
    assert.deepEqual(testimony.display, {
      entry: { status: "completed", text: destination.semanticAddress, admission: "admitted" }
    });
    const validated = admission.validate(testimony, "edge-execution-testimony.schema.json");
    assert.equal(validated.valid, true, JSON.stringify(validated.errors));
  }

  const admitted = await new GraphTokenScheduler(compiled.graph, overlay, {
    providers: {
      "provider:cell:mechanic:root.operation.1": () => ({
        outcomeValue: { outcomeVariant: "SUCCESS", admitted: true },
        outcomeVariant: "SUCCESS",
        disposition: "completed"
      })
    }
  }).execute({ request: true });
  assert.ok(admitted.cellTestimony.every((item) => item.display.entry.status === "completed"));
});

test("cell testimony omits outcome classification for undeclared variants", async () => {
  const { GraphTokenScheduler } = await api();
  const fixture = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "conformance/execution-graph/fixtures/cross-target-selection.plan.v3.json"), "utf8"));
  const providers = {
    "portable:cell:choose": (input) => ({ outcomeValue: input, outcomeVariant: input.route }),
    "portable:cell:left": (input) => ({ outcomeValue: { selected: "LEFT", requestId: input.requestId } }),
    "portable:cell:right": (input) => ({ outcomeValue: { selected: "RIGHT", requestId: input.requestId } })
  };
  const result = await new GraphTokenScheduler(fixture.plan.canonicalGraph, fixture.plan.realizationOverlay, {
    providers,
    rootExecutionId: fixture.rootExecutionId
  }).execute(fixture.input);
  assert.equal(result.observedPathDigest, fixture.expected.observedPathDigest);
  assert.ok(result.cellTestimony.every((item) => !Object.hasOwn(item, "outcomeClassification")));
});

test("pure mechanic provider evaluates scheduler-shaped cells", async () => {
  const providerPath = path.join(REPO_ROOT, "languages/typescript/runtimes/node/semantic-execution-graph-mechanic-provider.mjs");
  const { createMechanicProvider } = await import(pathToFileURL(providerPath).href);
  const provider = createMechanicProvider();
  const read = provider({ carrier: { value: 7 } }, { cellId: "cell:path", authorityId: "mechanic:path.v1", configuration: { op: "path", from: "input", path: "carrier.value" } });
  assert.equal(read.outcomeValue, 7);
  const built = provider({ value: 2 }, {
    cellId: "cell:object", authorityId: "mechanic:object.v1", decompositionInput: { value: 2 }, rootInput: { value: 2 },
    configuration: { op: "object", fields: { doubled: { op: "path", from: "input", path: "value" } } }
  });
  assert.deepEqual(built.outcomeValue, { doubled: 2 });
  const identity = provider({ kept: true }, { cellId: "cell:identity", authorityId: "mechanic:identity.v1" });
  assert.deepEqual(identity.outcomeValue, { kept: true });
});

test("compilation provider accepts a declared authority document", async () => {
  const query = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "examples/generic-capability/projected/query/conformance-query.json"), "utf8"));
  const providerPath = path.join(REPO_ROOT, "languages/typescript/runtimes/node/semantic-execution-graph-compilation-provider.mjs");
  const { compileSemanticExecutionGraph } = await import(pathToFileURL(providerPath).href);
  const { canonicalGraphDigest } = await api();
  const compiled = await compileSemanticExecutionGraph({}, { capabilityId: query.capabilityId, authorityGraph: query.authorityGraph, input: { case: "alpha" } });
  assert.equal(canonicalGraphDigest(compiled.graph), "sha256:4f287c3031480d042f18e4d26abcdecde5aa63234a9aa46681057cb892649feb");
  assert.equal(compiled.canonicalGraphDigest, "sha256:4f287c3031480d042f18e4d26abcdecde5aa63234a9aa46681057cb892649feb");
  assert.deepEqual(compiled.canonicalGraph, compiled.graph);
  assert.deepEqual(compiled.input, { case: "alpha" });
});

test("execute entry accepts a compile result and threads the case input", async () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"), "utf8"));
  const providerPath = path.join(REPO_ROOT, "languages/typescript/runtimes/node/semantic-execution-graph-execution-provider.mjs");
  const { executeSemanticExecutionGraph } = await import(pathToFileURL(providerPath).href);
  const providers = [
    { providerProfileId: "provider:parity.fold:body", module: "conformance/execution-graph/providers/parity-providers.node.mjs", export: "foldBody" },
    { providerProfileId: "provider:parity.compare", module: "conformance/execution-graph/providers/parity-providers.node.mjs", export: "compare" }
  ];
  const configuration = { rootExecutionId: fixture.rootExecutionId, overlayBindings: parityOverlayRule, providers };
  const compileResult = {
    graph: fixture.plan.canonicalGraph,
    canonicalGraph: fixture.plan.canonicalGraph,
    canonicalGraphDigest: fixture.plan.canonicalGraphDigest,
    sourceMap: {},
    input: fixture.input
  };
  const carried = await executeSemanticExecutionGraph(configuration, compileResult, { sdaRoot: REPO_ROOT });
  assert.equal(carried.observedPathDigest, "sha256:ce3a29784a10bc8414694afd727555a099c43247a9bbd8e8f9d414eb5a58fa8c");

  const withoutInput = { ...compileResult };
  delete withoutInput.input;
  const fromContext = await executeSemanticExecutionGraph(configuration, withoutInput, { sdaRoot: REPO_ROOT, rootInput: fixture.input });
  assert.equal(fromContext.observedPathDigest, "sha256:ce3a29784a10bc8414694afd727555a099c43247a9bbd8e8f9d414eb5a58fa8c");
});

test("compiler inlines a referenced transformation into the operation cell", async () => {
  const { SemanticExecutionGraphCompiler } = await api();
  const expression = { op: "object", fields: { value: { op: "literal", value: 1 } } };
  const sources = {
    capability: { capabilityId: "referenced-transform", rootScenarioId: "root" },
    scenarios: [{
      scenarioId: "root",
      input: { inputId: "in", contract: { contractId: "in.v1" } },
      event: { eventId: "event", executionAuthorityId: "root.v1" },
      outcome: { outcomeId: "out", contract: { contractId: "out.v1" }, terminal: true }
    }],
    transitions: [],
    executionAuthorities: [{
      id: "root.v1",
      owningScenarioId: "root",
      operations: [{ kind: "invoke-port", operationId: "root.op", cellId: "cell:mechanic:root.op", portId: "transform-port", providerSlotId: "slot:root.op" }]
    }],
    interfaceAuthority: {
      interfaceAuthorityType: "consumer-interface-authority.v1",
      portBindings: [{
        portId: "transform-port",
        platformCapabilityId: "sda-authority-transformation-port.v1",
        configuration: { transformationAuthorityRef: "semantic-transformation.authority.json", transformationId: "t.v1" }
      }]
    },
    semanticTransformations: [{ id: "t.v1", expression }]
  };
  const compiled = new SemanticExecutionGraphCompiler().compile(sources);
  const cell = compiled.graph.cells.find((item) => item.cellId === "cell:mechanic:root.op");
  assert.deepEqual(cell.execution.configuration.binding.configuration.expression, expression);
});

test("execute entry backfills a missing overlay digest before the scheduler", async () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"), "utf8"));
  const providerPath = path.join(REPO_ROOT, "languages/typescript/runtimes/node/semantic-execution-graph-execution-provider.mjs");
  const { executeSemanticExecutionGraph } = await import(pathToFileURL(providerPath).href);
  const plan = structuredClone(fixture.plan);
  delete plan.realizationOverlay.canonicalGraphDigest;
  const configuration = {
    rootExecutionId: fixture.rootExecutionId,
    providers: [
      { providerProfileId: "provider:parity.fold:body", module: "conformance/execution-graph/providers/parity-providers.node.mjs", export: "foldBody" },
      { providerProfileId: "provider:parity.compare", module: "conformance/execution-graph/providers/parity-providers.node.mjs", export: "compare" }
    ]
  };
  const result = await executeSemanticExecutionGraph(configuration, { plan, input: fixture.input }, { sdaRoot: REPO_ROOT });
  assert.equal(result.disposition, "completed");
  assert.equal(result.observedPathDigest, "sha256:ce3a29784a10bc8414694afd727555a099c43247a9bbd8e8f9d414eb5a58fa8c");
});

test("carrier-callable entry executes a declared graph from database-shaped input", async () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"), "utf8"));
  const providerPath = path.join(REPO_ROOT, "languages/typescript/runtimes/node/semantic-execution-graph-execution-provider.mjs");
  const { executeSemanticExecutionGraph } = await import(pathToFileURL(providerPath).href);
  const calls = [];
  const providers = {
    "provider:parity.fold:body": async (element) => {
      calls.push(element.caseId);
      return { outcomeValue: { caseId: element.caseId, actual: element.actual, expected: element.expected } };
    },
    "provider:parity.compare": async (results) => ({
      outcomeValue: { passed: results.every((item) => JSON.stringify(item.actual) === JSON.stringify(item.expected)), cases: results.map((item) => item.caseId) }
    })
  };
  const result = await executeSemanticExecutionGraph({}, { plan: fixture.plan, input: fixture.input }, { providers, rootExecutionId: fixture.rootExecutionId });
  assert.equal(result.disposition, "completed");
  assert.deepEqual(result.outcome, { passed: true, cases: ["alpha", "beta", "gamma"] });
  assert.equal(result.observedPathDigest, "sha256:ce3a29784a10bc8414694afd727555a099c43247a9bbd8e8f9d414eb5a58fa8c");
  assert.deepEqual(calls, ["alpha", "beta", "gamma"]);
});

test("carrier-callable entry forwards the observation sink and clocks to the scheduler", async () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "conformance/execution-graph/fixtures/cross-target-selection.plan.v3.json"), "utf8"));
  const providerPath = path.join(REPO_ROOT, "languages/typescript/runtimes/node/semantic-execution-graph-execution-provider.mjs");
  const { executeSemanticExecutionGraph } = await import(pathToFileURL(providerPath).href);
  const providers = {
    "portable:cell:choose": (input) => ({ outcomeValue: input, outcomeVariant: input.route }),
    "portable:cell:left": (input) => ({ outcomeValue: { selected: "LEFT", requestId: input.requestId } }),
    "portable:cell:right": (input) => ({ outcomeValue: { selected: "RIGHT", requestId: input.requestId } })
  };
  const observed = [];
  const result = await executeSemanticExecutionGraph({}, { plan: fixture.plan, input: fixture.input }, {
    providers,
    rootExecutionId: fixture.rootExecutionId,
    onTestimony: (entry) => observed.push(entry),
    now: () => "2026-09-14T12:00:00.000Z",
    monotonic: () => 1.5
  });
  assert.equal(result.observedPathDigest, fixture.expected.observedPathDigest);
  assert.deepEqual(observed.map((entry) => entry.cellId ?? entry.edgeId), ["cell:choose", "edge:left", "cell:left"]);
  assert.equal(observed[0].startedAt, "2026-09-14T12:00:00.000Z");
  assert.equal(observed[0].completedAt, "2026-09-14T12:00:00.000Z");
  assert.equal(observed[0].durationMilliseconds, 0);
  assert.equal(observed[0].cellAltitude, "mechanic");
});

test("carrier-callable entry resolves providers declared in the configuration", async () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"), "utf8"));
  const providerPath = path.join(REPO_ROOT, "languages/typescript/runtimes/node/semantic-execution-graph-execution-provider.mjs");
  const { executeSemanticExecutionGraph } = await import(pathToFileURL(providerPath).href);
  const configuration = {
    rootExecutionId: fixture.rootExecutionId,
    providers: [
      { providerProfileId: "provider:parity.fold:body", module: "conformance/execution-graph/providers/parity-providers.node.mjs", export: "foldBody" },
      { providerProfileId: "provider:parity.compare", module: "conformance/execution-graph/providers/parity-providers.node.mjs", export: "compare" }
    ]
  };
  const result = await executeSemanticExecutionGraph(
    configuration,
    { plan: fixture.plan, input: fixture.input },
    { sdaRoot: REPO_ROOT }
  );
  assert.equal(result.disposition, "completed");
  assert.deepEqual(result.outcome, { passed: true, cases: ["alpha", "beta", "gamma"] });
  assert.equal(result.observedPathDigest, "sha256:ce3a29784a10bc8414694afd727555a099c43247a9bbd8e8f9d414eb5a58fa8c");
});

const parityOverlayRule = [
  { mechanicId: "sda-memory-scenario-loader.v1", providerProfileId: "provider:parity.fold:body" },
  { mechanicId: "parity-compare", providerProfileId: "provider:parity.compare" }
].map((entry) => ({ ...entry, providerProfileDigest: `sha256:${"0".repeat(64)}`, implementationRef: "fixture" }));

test("overlay builder materializes one binding per required provider slot", async () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"), "utf8"));
  const overlayPath = path.join(REPO_ROOT, "languages/typescript/runtimes/node/semantic-execution-graph-overlay-provider.mjs");
  const { buildSemanticExecutionGraphOverlay } = await import(pathToFileURL(overlayPath).href);
  const overlay = buildSemanticExecutionGraphOverlay(
    { targetId: "node", bindings: parityOverlayRule },
    { canonicalGraph: fixture.plan.canonicalGraph, canonicalGraphDigest: fixture.plan.canonicalGraphDigest }
  );
  assert.equal(overlay.canonicalGraphDigest, fixture.plan.canonicalGraphDigest);
  assert.deepEqual(
    overlay.providerBindings.map((binding) => [binding.slotId, binding.cellId, binding.mechanicId]),
    fixture.plan.canonicalGraph.requiredProviderSlots.map((slot) => [slot.slotId, slot.cellId, slot.mechanicId])
  );
  assert.deepEqual([...overlay.providerBindings.map((binding) => binding.providerProfileId)].sort(), ["provider:parity.compare", "provider:parity.fold:body"]);
});

test("execute entry builds the overlay from the declared binding rule", async () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"), "utf8"));
  const providerPath = path.join(REPO_ROOT, "languages/typescript/runtimes/node/semantic-execution-graph-execution-provider.mjs");
  const { executeSemanticExecutionGraph } = await import(pathToFileURL(providerPath).href);
  const plan = structuredClone(fixture.plan);
  delete plan.realizationOverlay;
  const configuration = {
    rootExecutionId: fixture.rootExecutionId,
    overlayBindings: parityOverlayRule,
    providers: [
      { providerProfileId: "provider:parity.fold:body", module: "conformance/execution-graph/providers/parity-providers.node.mjs", export: "foldBody" },
      { providerProfileId: "provider:parity.compare", module: "conformance/execution-graph/providers/parity-providers.node.mjs", export: "compare" }
    ]
  };
  const result = await executeSemanticExecutionGraph(configuration, { plan, input: fixture.input }, { sdaRoot: REPO_ROOT });
  assert.equal(result.disposition, "completed");
  assert.equal(result.observedPathDigest, "sha256:ce3a29784a10bc8414694afd727555a099c43247a9bbd8e8f9d414eb5a58fa8c");
});

test("declared-read provider executes a statement declared in the cell binding", async () => {
  const providerPath = path.join(REPO_ROOT, "languages/typescript/runtimes/node/semantic-execution-graph-declared-read-provider.mjs");
  const { createDeclaredReadProvider } = await import(pathToFileURL(providerPath).href);
  const provider = createDeclaredReadProvider({
    readQuery: async (statement) => {
      assert.equal(statement, "SELECT graph_source FROM analysis.v_capability_graph_source");
      return { truncated: false, recordsets: [[{ graph_source: '{"answer":42}' }]] };
    }
  });
  const outcome = await provider({ payload: { name: "alpha" } }, {
    configuration: { kind: "invoke-port", portId: "p", binding: { configuration: { statement: "SELECT graph_source FROM analysis.v_capability_graph_source", resultColumn: "graph_source" } } }
  });
  assert.deepEqual(outcome.outcomeValue, { answer: 42 });
  await assert.rejects(() => provider({}, { configuration: {} }), /DECLARED_READ_STATEMENT_MISSING/);
});

test("carrier-callable entry resolves a declared-read factory with the host context", async () => {
  const read = cell("cell:read", { authorityId: "operation:sda-embodiment-plan-port.v1", inputContract: "in.v1", outcomeContract: "out.v1", terminal: true });
  read.execution.configuration = {
    kind: "invoke-port", portId: "read-port",
    binding: { platformCapabilityId: "sda-embodiment-plan-port.v1", configuration: { statement: "SELECT graph_source", resultColumn: "graph_source" } }
  };
  const source = graph("declared-read", read, [read], []);
  source.requiredProviderSlots = source.requiredProviderSlots.map((slot) => ({ ...slot, mechanicId: "sda-embodiment-plan-port.v1" }));
  const overlay = await overlayFor(source, { [read.cellId]: "sda-declared-read-graph-provider.v1" });
  const providerPath = path.join(REPO_ROOT, "languages/typescript/runtimes/node/semantic-execution-graph-execution-provider.mjs");
  const { executeSemanticExecutionGraph } = await import(pathToFileURL(providerPath).href);
  const configuration = {
    providers: [{
      providerProfileId: "sda-declared-read-graph-provider.v1",
      module: "languages/typescript/runtimes/node/semantic-execution-graph-declared-read-provider.mjs",
      export: "createDeclaredReadProvider",
      factory: true
    }]
  };
  const result = await executeSemanticExecutionGraph(
    configuration,
    { canonicalGraph: source, realizationOverlay: overlay },
    { sdaRoot: REPO_ROOT, readQuery: async () => ({ truncated: false, recordsets: [[{ graph_source: '{"answer":42}' }]] }) }
  );
  assert.deepEqual(result.outcome, { answer: 42 });
});

test("carrier-callable entry threads declared effect-context values into a declared factory", async () => {
  const referenceName = "DECLARED_EFFECT_CONTEXT_REFERENCE";
  const endpointAuthorityDigest = `sha256:${"c".repeat(64)}`;
  const root = cell("cell:declared-effect-context", {
    authorityId: "operation:sda-external-credential-reference-binding-port.v1",
    inputContract: "bind-external-credential-reference-input.v1",
    outcomeContract: "external-credential-binding-evidence.v1",
    terminal: true
  });
  root.execution.configuration = {
    kind: "invoke-port",
    portId: "cell:declared-effect-context:port",
    binding: {
      platformCapabilityId: "sda-external-credential-reference-binding-port.v1",
      configuration: {
        credentialAuthorities: [{
          referenceName,
          source: "environment",
          requestingCapabilityIds: ["declared-effect-context-capability"],
          endpointAuthorityDigests: [endpointAuthorityDigest],
          effectScopes: ["declared-effect-context-scope"],
          injectionRule: { id: "declared-effect-context-rule.v1", headerName: "x-declared-effect-context" }
        }]
      }
    }
  };
  const source = graph("declared-effect-context", root, [root], []);
  const overlay = await overlayFor(source, { [root.cellId]: "sda-platform-effect-provider.v1" });
  const providerPath = path.join(REPO_ROOT, "languages/typescript/runtimes/node/semantic-execution-graph-execution-provider.mjs");
  const { executeSemanticExecutionGraph } = await import(pathToFileURL(providerPath).href);
  const plan = { canonicalGraph: source, realizationOverlay: overlay };
  const request = {
    contractId: "bind-external-credential-reference-input.v1",
    payload: {
      credentialReference: referenceName,
      invocationIdentity: "invocation-declared-effect-context",
      requestingCapabilityId: "declared-effect-context-capability",
      endpointAuthorityDigest,
      effectScope: "declared-effect-context-scope"
    }
  };
  const calls = [];
  const configuration = {
    rootExecutionId: "declared-effect-context.execution",
    providers: [{
      providerProfileId: "sda-platform-effect-provider.v1",
      module: "languages/typescript/runtimes/node/semantic-execution-graph-effect-provider.mjs",
      export: "createPlatformEffectProvider",
      factory: true
    }],
    effectContextOverrides: {
      credentialReader: () => { calls.push("declared-override"); return "declared-override-secret"; }
    }
  };
  const declared = await executeSemanticExecutionGraph(configuration, plan, { sdaRoot: REPO_ROOT, rootInput: request });
  assert.equal(declared.outcome.disposition, "BOUND");
  assert.deepEqual(calls, ["declared-override"]);

  const carried = await executeSemanticExecutionGraph(configuration, plan, {
    sdaRoot: REPO_ROOT,
    rootInput: request,
    effectContextOverrides: {
      credentialReader: () => { calls.push("carrier-override"); return "carrier-override-secret"; }
    }
  });
  assert.equal(carried.outcome.disposition, "BOUND");
  assert.deepEqual(calls, ["declared-override", "carrier-override"]);

  const primitivesPath = path.join(REPO_ROOT, "languages/typescript/runtimes/node/native-mechanic-primitives.mjs");
  const { createGovernedEffectContext } = await import(pathToFileURL(primitivesPath).href);
  const declaredContext = createGovernedEffectContext({
    credentialReader: () => { calls.push("declared-context"); return "declared-context-secret"; }
  });
  const carrierContext = createGovernedEffectContext({
    credentialReader: () => { calls.push("carrier-context"); return "carrier-context-secret"; }
  });
  const contextCarried = await executeSemanticExecutionGraph(
    { ...configuration, effectContextOverrides: undefined, effectContext: declaredContext },
    plan,
    { sdaRoot: REPO_ROOT, rootInput: request, effectContext: carrierContext }
  );
  assert.equal(contextCarried.outcome.disposition, "BOUND");
  assert.deepEqual(calls, ["declared-override", "carrier-override", "carrier-context"]);
  assert.equal(declaredContext.credentialBindings.size, 0);
  assert.equal(carrierContext.credentialBindings.size, 1);
});

test("platform effect provider dispatches the declared effect port", async () => {
  const providerPath = path.join(REPO_ROOT, "languages/typescript/runtimes/node/semantic-execution-graph-effect-provider.mjs");
  const { createPlatformEffectProvider } = await import(pathToFileURL(providerPath).href);
  const provider = createPlatformEffectProvider({
    effects: { "sda-governed-http-exchange-port.v1": async (_configuration, input) => ({ observed: input }) }
  });
  const outcome = await provider({ request: 1 }, {
    configuration: { kind: "invoke-port", portId: "p", binding: { platformCapabilityId: "sda-governed-http-exchange-port.v1", configuration: {} } }
  });
  assert.deepEqual(outcome.outcomeValue, { observed: { request: 1 } });
  await assert.rejects(
    () => provider({}, { configuration: { kind: "invoke-port", portId: "p", binding: { platformCapabilityId: "sda-unknown-effect.v1" } } }),
    /MISSING_SDA_PLATFORM_CAPABILITY/
  );
});

test("composite transformation re-entry is scoped to its incoming sequence input", async () => {
  const expression = { op: "path", from: "input", path: "value" };
  const sources = {
    capability: { capabilityId: "composite-scope", rootScenarioId: "root" },
    scenarios: [{
      scenarioId: "root",
      input: { inputId: "in", contract: { contractId: "in.v1" } },
      event: { eventId: "event", executionAuthorityId: "root.v1" },
      outcome: { outcomeId: "out", contract: { contractId: "out.v1" }, terminal: true }
    }],
    transitions: [],
    executionAuthorities: [{
      id: "root.v1",
      owningScenarioId: "root",
      operations: [
        { kind: "invoke-port", operationId: "root.value", cellId: "cell:mechanic:root.value", portId: "value-port", providerSlotId: "slot:root.value" },
        { kind: "invoke-port", operationId: "root.transform", cellId: "cell:mechanic:root.transform", portId: "transform-port", providerSlotId: "slot:root.transform" }
      ]
    }],
    interfaceAuthority: {
      interfaceAuthorityType: "consumer-interface-authority.v1",
      portBindings: [
        { portId: "value-port", platformCapabilityId: "sda-declarative-value-port.v1", configuration: {} },
        { portId: "transform-port", platformCapabilityId: "sda-authority-transformation-port.v1", configuration: { expression } }
      ]
    }
  };
  const rule = [
    { mechanicId: "sda-declarative-value-port.v1", providerProfileId: "provider:value" },
    { mechanicId: "sda-authority-transformation-port.v1", providerProfileId: "provider:pure" },
    { mechanicId: "path", providerProfileId: "provider:pure" }
  ].map((entry) => ({ ...entry, providerProfileDigest: `sha256:${"0".repeat(64)}`, implementationRef: "fixture" }));

  const { SemanticExecutionGraphCompiler, canonicalGraphDigest } = await api();
  const compiled = new SemanticExecutionGraphCompiler().compile(sources);
  const overlayPath = path.join(REPO_ROOT, "languages/typescript/runtimes/node/semantic-execution-graph-overlay-provider.mjs");
  const { buildSemanticExecutionGraphOverlay } = await import(pathToFileURL(overlayPath).href);
  const executionPath = path.join(REPO_ROOT, "languages/typescript/runtimes/node/semantic-execution-graph-execution-provider.mjs");
  const { executeSemanticExecutionGraph } = await import(pathToFileURL(executionPath).href);
  const mechanicPath = path.join(REPO_ROOT, "languages/typescript/runtimes/node/semantic-execution-graph-mechanic-provider.mjs");
  const { createMechanicProvider } = await import(pathToFileURL(mechanicPath).href);
  const overlay = buildSemanticExecutionGraphOverlay(
    { targetId: "node", bindings: rule },
    { canonicalGraph: compiled.graph, canonicalGraphDigest: canonicalGraphDigest(compiled.graph) });

  const result = await executeSemanticExecutionGraph(
    { overlayBindings: rule, rootExecutionId: "execution:composite-scope" },
    { canonicalGraph: compiled.graph, realizationOverlay: overlay, input: { root: 1 } },
    { providers: { "provider:value": () => ({ outcomeValue: { value: 42 } }), "provider:pure": createMechanicProvider() } });

  assert.equal(result.disposition, "completed");
  assert.equal(result.outcome, 42);
});

test("route-cancelled recurrence follows its declared cancellation edge at the iteration boundary", async () => {
  const { GraphTokenScheduler, SemanticExecutionGraphValidator } = await api();
  const loop = cell("cell:cancel-loop", { variants: ["CONTINUE", "STOP"] });
  const done = cell("cell:cancel-done", { terminal: true });
  const cancelled = cell("cell:cancelled", { terminal: true });
  const recur = edge("edge:cancel-recur", "recurrence", loop, loop, {
    selectsVariant: "CONTINUE", groupId: "group:cancel-recur", recurrenceAuthorityId: "recurrence:cancel"
  });
  const stop = edge("edge:cancel-stop", "selection", loop, done, { selectsVariant: "STOP", groupId: "group:cancel-stop" });
  const cancel = edge("edge:cancel-route", "cancellation", loop, cancelled, { groupId: "group:cancel-route" });
  const source = graph("route-cancelled", loop, [loop, done, cancelled], [recur, stop, cancel], {
    edgeGroups: [
      { groupId: "group:cancel-recur", kind: "recurrence", edgeIds: [recur.edgeId], policy: "bounded" },
      { groupId: "group:cancel-stop", kind: "selection", edgeIds: [stop.edgeId], policy: "exactly-one", exhaustive: true, exclusive: true },
      { groupId: "group:cancel-route", kind: "cancellation", edgeIds: [cancel.edgeId], policy: "first-match" }
    ],
    recurrenceAuthorities: [{ recurrenceAuthorityId: "recurrence:cancel", continuationVariant: "CONTINUE", stopVariant: "STOP", maximumIterations: 3, cancellationPolicy: "route-cancelled", authorityDigest: D }]
  });
  const overlay = await overlayFor(source);
  assert.equal(new SemanticExecutionGraphValidator().validate(source, overlay).disposition, "ADMITTED");
  let checks = 0;
  const result = await new GraphTokenScheduler(source, overlay, {
    providers: {
      "provider:cell:cancel-loop": (input) => ({ outcomeValue: input, outcomeVariant: "CONTINUE" }),
      "provider:cell:cancel-done": (input) => input,
      "provider:cell:cancelled": (input) => ({ outcomeValue: { ...input, routedCancellation: true } })
    },
    cancelled: () => ++checks > 1
  }).execute({});
  assert.equal(result.disposition, "completed");
  assert.deepEqual(result.outcome, { routedCancellation: true });
  assert.ok(result.edgeTestimony.some((item) => item.edgeId === cancel.edgeId));
});

test("failure and cancellation use declared exceptional routes", async () => {
  const { GraphTokenScheduler, SemanticExecutionGraphValidator } = await api();
  for (const [kind, disposition] of [["failure", "failed"], ["cancellation", "cancelled"]]) {
    const root = cell(`cell:${kind}`, { variants: [kind === "failure" ? "FAILURE" : "CANCELLED"] });
    const terminal = cell(`cell:${kind}:terminal`, { terminal: true });
    const route = edge(`edge:${kind}`, kind, root, terminal, { groupId: `group:${kind}` });
    const source = graph(kind, root, [root, terminal], [route], {
      edgeGroups: [{ groupId: `group:${kind}`, kind, edgeIds: [route.edgeId], policy: "first-match" }]
    });
    const overlay = await overlayFor(source);
    assert.equal(new SemanticExecutionGraphValidator().validate(source, overlay).disposition, "ADMITTED");
    const providers = {
      [`provider:${root.cellId}`]: () => ({ outcomeValue: { routed: kind }, outcomeVariant: kind === "failure" ? "FAILURE" : "CANCELLED", disposition }),
      [`provider:${terminal.cellId}`]: (input) => input
    };
    const result = await new GraphTokenScheduler(source, overlay, { providers }).execute({});
    assert.deepEqual(result.edgeTestimony.map((item) => item.edgeId), [route.edgeId]);
  }
});

test("physical effects require a physical cell, graph context, and provider testimony", async () => {
  const { GraphTokenScheduler, SemanticExecutionGraphValidator, verifyObservedTopology } = await api();
  const physical = cell("cell:physical", { altitude: "physical", kind: "physical", primitiveProfileId: "primitive:test", terminal: true });
  const source = graph("physical", physical, [physical], []);
  const overlay = await overlayFor(source);
  assert.equal(new SemanticExecutionGraphValidator().validate(source, overlay).disposition, "ADMITTED");
  const effects = [];
  const result = await new GraphTokenScheduler(source, overlay, {
    providers: { "provider:cell:physical": async (input, context) => ({ outcomeValue: await context.invokePhysicalEffect("primitive:test", input, () => ({ effected: true })) }) },
    effectSink: (item) => effects.push(item)
  }).execute({});
  assert.equal(effects.length, 1);
  assert.equal(verifyObservedTopology(source, result.cellTestimony, result.edgeTestimony, effects).disposition, "CONFORMING");
  const injected = verifyObservedTopology(source, result.cellTestimony, result.edgeTestimony, [{ effectId: "node-only-effect" }]);
  assert.equal(injected.disposition, "NON_CONFORMING");
  assert.ok(injected.findings.some((item) => item.code === "UNDECLARED_PHYSICAL_EFFECT"));
});

test("graph admission rejects undeclared cycles, join gaps, and overlay mutation", async () => {
  const { SemanticExecutionGraphValidator } = await api();
  const a = cell("cell:a");
  const b = cell("cell:b");
  const ab = edge("edge:ab", "sequence", a, b);
  const ba = edge("edge:ba", "sequence", b, a);
  const cyclic = graph("invalid-cycle", a, [a, b], [ab, ba]);
  assert.ok(new SemanticExecutionGraphValidator().validate(cyclic).findings.some((item) => item.code === "UNDECLARED_RECURRENCE"));

  const joinEdge = edge("edge:join", "join", a, b, { groupId: "group:join", joinSlotId: "one" });
  const invalidJoin = graph("invalid-join", a, [a, b], [joinEdge], {
    edgeGroups: [{ groupId: "group:join", kind: "join", edgeIds: [joinEdge.edgeId], policy: "all-required", joinCellId: b.cellId, requiredSlotIds: ["one", "two"] }]
  });
  assert.ok(new SemanticExecutionGraphValidator().validate(invalidJoin).findings.some((item) => item.code === "JOIN_INPUT_UNSATISFIED"));

  const overlay = await overlayFor(graph("overlay", a, [a], []));
  overlay.canonicalGraphDigest = D;
  assert.ok(new SemanticExecutionGraphValidator().validate(graph("overlay", a, [a], []), overlay).findings.some((item) => item.code === "CANONICAL_TOPOLOGY_DIVERGENCE"));

  // A route may not select an outcome its source cell never declares.
  const router = cell("cell:router", { variants: ["LEFT", "RIGHT"] });
  const target = cell("cell:target", { terminal: true });
  const ghost = edge("edge:ghost", "selection", router, target, { selectsVariant: "MIDDLE", groupId: "group:ghost" });
  const undeclaredVariant = graph("undeclared-variant", router, [router, target], [ghost], {
    edgeGroups: [{ groupId: "group:ghost", kind: "selection", edgeIds: [ghost.edgeId], policy: "exactly-one", exhaustive: true, exclusive: true }]
  });
  assert.ok(new SemanticExecutionGraphValidator().validate(undeclaredVariant).findings.some((item) => item.code === "UNDECLARED_BRANCH_VARIANT"));
});

test("transformation compiler exposes conditional and collection control as topology", async () => {
  const { SemanticTransformationGraphCompiler } = await api();
  const expression = {
    op: "if",
    when: { op: "equals", left: { op: "path", from: "input", path: "enabled" }, right: { op: "literal", value: true } },
    then: { op: "map", from: { op: "path", from: "input", path: "items" }, as: "item", value: { op: "path", from: "item", path: "" } },
    else: { op: "literal", value: [] }
  };
  const fragment = new SemanticTransformationGraphCompiler().compile("transform:fixture", expression, "cell:parent");
  assert.ok(fragment.edgeGroups.some((group) => group.kind === "selection"));
  assert.ok(fragment.edges.some((item) => item.kind === "recurrence"));
  assert.ok(fragment.cells.length >= 7);
  assert.ok(fragment.cells.every((item) => item.sourcePointers.length > 0));
});

test("every admitted language target is observable and no target is silently waived", async () => {
  const { canonicalGraphDigest } = await api();
  const record = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "conformance/execution-graph/language-graph-v1-conformance.json"), "utf8"));
  const fixture = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, record.fixtureRef), "utf8"));

  // The conformance record must describe the fixture it claims to govern.
  assert.equal(record.canonicalGraphDigest, canonicalGraphDigest(fixture.plan.canonicalGraph));
  assert.equal(record.expectedObservedPathDigest, fixture.expected.observedPathDigest);

  const admission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel/schemas"));
  assert.equal(admission.validate(record, "language-execution-graph-conformance.schema.json").valid, true);

  for (const target of record.targets) {
    assert.ok(["ADMITTED", "HELD"].includes(target.status), `${target.targetId} carries an unknown status`);
    if (target.status === "HELD") {
      // A held target must say why; silence is how a waiver hides.
      assert.ok(typeof target.reason === "string" && target.reason.length > 0, `${target.targetId} is HELD without a stated reason`);
      continue;
    }
    // An admitted target must be observable: its scheduler and its test must exist.
    for (const reference of [target.schedulerRef, target.testRef]) {
      assert.ok(
        fs.existsSync(path.join(REPO_ROOT, reference)),
        `admitted target '${target.targetId}' references '${reference}', which does not exist`
      );
    }
  }
});

function effectDescentSources(options = {}) {
  const exchangePort = options.exchangePort ?? "sda-governed-http-exchange-port.v1";
  return {
    capability: { capabilityId: "effect-descent", rootScenarioId: "root" },
    authorityDigest: D,
    scenarios: [{
      scenarioId: "root",
      input: { inputId: "root-input", contract: { contractId: "intent.v1" } },
      event: { eventId: "root-event", executionAuthorityId: "root.v1" },
      outcome: { outcomeId: "root-outcome", contract: { contractId: "result.v1" }, terminal: true }
    }],
    transitions: [],
    executionAuthorities: [{
      id: "root.v1",
      owningScenarioId: "root",
      operations: [
        {
          operationId: "root.exchange", kind: "invoke-port", portId: "exchange-port",
          inputContractId: "intent.v1", outcomeContractId: "exchange-evidence.v1",
          ...(options.exchangeOutcomeVariants ? { outcomeVariants: options.exchangeOutcomeVariants } : {})
        },
        { operationId: "root.settle", kind: "invoke-port", portId: "settle-port", inputContractId: "exchange-evidence.v1", outcomeContractId: "result.v1" }
      ]
    }],
    interfaceAuthority: {
      interfaceAuthorityType: "consumer-interface-authority.v1",
      contractValidatorCapabilityId: "sda-fixture-contract-validator.v1",
      interfaces: [],
      portBindings: [
        { portId: "exchange-port", platformCapabilityId: exchangePort, configuration: { endpointAuthorities: [] } },
        { portId: "settle-port", platformCapabilityId: "sda-declarative-value-port.v1", configuration: { outcome: { carrierType: "result.v1" } } }
      ],
      projectionBindings: []
    },
    ...(options.eventPorts ? { eventPorts: options.eventPorts } : {})
  };
}

test("an effect-port operation compiles into the provider and physical altitude descent", async () => {
  const { SemanticExecutionGraphCompiler, SemanticExecutionGraphValidator, canonicalGraphDigest } = await api();
  const compiled = new SemanticExecutionGraphCompiler().compile(effectDescentSources());
  const graph = compiled.graph;
  const mechanic = graph.cells.find((cell) => cell.cellId === "cell:mechanic:root.exchange");
  const provider = graph.cells.find((cell) => cell.cellId === "cell:provider:root.exchange");
  const physical = graph.cells.find((cell) => cell.cellId === "cell:physical:root.exchange");
  assert.ok(mechanic, "the operation mechanic cell remains");
  assert.ok(provider, "the provider descent cell is materialized");
  assert.ok(physical, "the physical descent cell is materialized");

  assert.equal(provider.altitude, "provider");
  assert.equal(provider.execution.kind, "provider");
  assert.equal(provider.parentCellId, mechanic.cellId);
  assert.equal(provider.execution.authorityId, "provider:sda-governed-http-exchange-port.v1");
  assert.equal(provider.execution.providerSlotId, "slot:cell:provider:root.exchange");
  assert.equal(provider.input.portId, "cell:provider:root.exchange:input");
  assert.equal(provider.input.contractId, "intent.v1");
  assert.equal(provider.outcome.portId, "cell:provider:root.exchange:outcome");
  assert.equal(provider.outcome.contractId, "exchange-evidence.v1");
  assert.ok(provider.sourcePointers.length > 0 && provider.sourceAuthorityDigests.length > 0);

  assert.equal(physical.altitude, "physical");
  assert.equal(physical.execution.kind, "physical");
  assert.equal(physical.parentCellId, provider.cellId);
  assert.equal(physical.execution.primitiveProfileId, "sda-governed-http-exchange-port.v1");
  assert.equal(physical.execution.providerSlotId, "slot:cell:physical:root.exchange");
  assert.equal(physical.execution.configuration.binding.platformCapabilityId, "sda-governed-http-exchange-port.v1");
  assert.deepEqual(physical.execution.configuration.binding.configuration.endpointAuthorities, []);
  assert.equal(physical.input.portId, "cell:physical:root.exchange:input");
  assert.equal(physical.input.contractId, "exchange-evidence.v1");
  assert.equal(physical.outcome.portId, "cell:physical:root.exchange:outcome");
  assert.equal(physical.outcome.contractId, "exchange-evidence.v1");
  assert.ok(physical.sourcePointers.length > 0 && physical.sourceAuthorityDigests.length > 0);

  assert.deepEqual(
    graph.edges.filter((edge) => edge.kind === "sequence").map((edge) => `${edge.from.cellId}->${edge.to.cellId}`).sort(),
    [
      "cell:mechanic:root.exchange->cell:mechanic:root.settle",
      "cell:provider:root.exchange->cell:physical:root.exchange"
    ]
  );
  assert.deepEqual(
    graph.edges.filter((edge) => edge.kind === "return").map((edge) => `${edge.from.cellId}->${edge.to.cellId}`).sort(),
    [
      "cell:mechanic:root.settle->cell:scenario:root",
      "cell:physical:root.exchange->cell:mechanic:root.exchange"
    ]
  );
  assert.deepEqual(
    graph.decompositions.find((item) => item.parentCellId === mechanic.cellId),
    {
      parentCellId: "cell:mechanic:root.exchange",
      entryCellIds: ["cell:provider:root.exchange"],
      exitCellIds: ["cell:physical:root.exchange"],
      returnBindingAuthorityId: "binding:return:cell:mechanic:root.exchange"
    }
  );
  assert.deepEqual(
    graph.requiredProviderSlots
      .filter((slot) => slot.cellId === provider.cellId || slot.cellId === physical.cellId)
      .map((slot) => [slot.slotId, slot.cellId, slot.mechanicId]),
    [
      ["slot:cell:physical:root.exchange", "cell:physical:root.exchange", "sda-governed-http-exchange-port.v1"],
      ["slot:cell:provider:root.exchange", "cell:provider:root.exchange", "sda-governed-http-exchange-port.v1"]
    ]
  );
  assert.ok(compiled.sourceMap["cell:provider:root.exchange"].includes("executionAuthorities/root/operations/0"));
  assert.ok(compiled.sourceMap["cell:physical:root.exchange"].includes("executionAuthorities/root/operations/0"));

  const admitted = new SemanticExecutionGraphValidator().validate(graph);
  assert.equal(admitted.disposition, "ADMITTED", JSON.stringify(admitted.findings));
  const admission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel/schemas"));
  assert.equal(admission.validate(graph, "semantic-execution-graph.schema.json").valid, true);
  assert.equal(canonicalGraphDigest(graph), canonicalGraphDigest(new SemanticExecutionGraphCompiler().compile(effectDescentSources()).graph));
});

test("an observational effect descent echoes the provider outcome without re-invoking the port", async () => {
  const { SemanticExecutionGraphCompiler, GraphTokenScheduler, SemanticExecutionGraphValidator } = await api();
  const compiled = new SemanticExecutionGraphCompiler().compile(effectDescentSources({
    exchangeOutcomeVariants: [
      { variantId: "BOUND", classification: "success" },
      { variantId: "CREDENTIAL_NOT_AVAILABLE", classification: "failure" }
    ]
  }));
  const graph = compiled.graph;
  const physical = graph.cells.find((cell) => cell.cellId === "cell:physical:root.exchange");
  assert.equal(physical.execution.observational, true);
  const admission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel/schemas"));
  assert.equal(admission.validate(graph, "semantic-execution-graph.schema.json").valid, true);

  const overlay = await overlayFor(graph);
  assert.equal(new SemanticExecutionGraphValidator().validate(graph, overlay).disposition, "ADMITTED");

  const providerEvidence = {
    reachedStage: "credential-binding", exchangeCount: 0, transportDisposition: "denied", redactionVerified: true, httpStatus: 0
  };
  const providerOutcome = { outcomeVariant: "BOUND", ...providerEvidence, credentialMaterial: "must-not-surface" };
  let providerCalls = 0;
  let physicalCalls = 0;
  const result = await new GraphTokenScheduler(graph, overlay, {
    providers: {
      "provider:cell:provider:root.exchange": async (input) => {
        providerCalls += 1;
        assert.deepEqual(input, { symbol: "AVGO" });
        return { outcomeValue: providerOutcome, outcomeVariant: "BOUND" };
      },
      "provider:cell:physical:root.exchange": async () => {
        physicalCalls += 1;
        return { outcomeValue: { outcomeVariant: "CREDENTIAL_NOT_AVAILABLE" } };
      },
      "provider:cell:mechanic:root.settle": (input) => ({ outcomeValue: input })
    }
  }).execute({ symbol: "AVGO" });

  assert.equal(providerCalls, 1);
  assert.equal(physicalCalls, 0);
  const byId = new Map(result.cellTestimony.map((item) => [item.cellId, item]));
  const providerTestimony = byId.get("cell:provider:root.exchange");
  const physicalTestimony = byId.get("cell:physical:root.exchange");
  const operationTestimony = byId.get("cell:mechanic:root.exchange");
  assert.equal(providerTestimony.outcomeVariant, "BOUND");
  assert.equal(physicalTestimony.outcomeVariant, "BOUND");
  assert.deepEqual(physicalTestimony.providerEvidence, providerEvidence);
  assert.equal(physicalTestimony.outcomeClassification, "success");
  assert.equal(physicalTestimony.outcomeDigest, providerTestimony.outcomeDigest);
  assert.equal(operationTestimony.outcomeVariant, "BOUND");
  assert.equal(operationTestimony.outcomeDigest, providerTestimony.outcomeDigest);
  assert.deepEqual(result.outcome, providerOutcome);
  assert.equal(JSON.stringify(result.cellTestimony).includes("credentialMaterial"), false);
  for (const item of result.cellTestimony) {
    const validated = admission.validate(item, "cell-execution-testimony.schema.json");
    assert.equal(validated.valid, true, JSON.stringify(validated.errors));
  }
});

test("a declared effects invocation port descends while a non-effect capability is unchanged", async () => {
  const { SemanticExecutionGraphCompiler, canonicalGraphDigest } = await api();
  const declared = new SemanticExecutionGraphCompiler().compile(effectDescentSources({
    exchangePort: "sda-custom-effect-port.v1",
    eventPorts: [{ platformCapabilityId: "sda-custom-effect-port.v1", invocation: "effects" }]
  })).graph;
  assert.ok(declared.cells.some((cell) => cell.cellId === "cell:provider:root.exchange" && cell.altitude === "provider"));
  assert.ok(declared.cells.some((cell) => cell.cellId === "cell:physical:root.exchange" && cell.altitude === "physical"));

  const unchanged = new SemanticExecutionGraphCompiler().compile(effectDescentSources({
    exchangePort: "sda-declarative-value-port.v1",
    eventPorts: [{ platformCapabilityId: "sda-declarative-value-port.v1", invocation: "configuration" }]
  })).graph;
  assert.equal(unchanged.cells.some((cell) => cell.altitude === "provider" || cell.altitude === "physical"), false);
  assert.deepEqual(
    unchanged.cells.map((cell) => cell.cellId),
    ["cell:mechanic:root.exchange", "cell:mechanic:root.settle", "cell:scenario:root"]
  );
  assert.equal(canonicalGraphDigest(unchanged), canonicalGraphDigest(new SemanticExecutionGraphCompiler().compile(effectDescentSources({
    exchangePort: "sda-declarative-value-port.v1"
  })).graph));
});

test("carrier entry admits from the plan catalog for the kernel-native contract-admission mechanic", async () => {
  const { executeSemanticExecutionGraph } = await import(pathToFileURL(path.join(
    REPO_ROOT, "languages/typescript/runtimes/node/semantic-execution-graph-execution-provider.mjs")).href);
  const { canonicalGraphDigest } = await api();
  const admit = cell("cell:admit", {
    authorityId: "operation:sda-schema-contract-admission.v1",
    inputContract: "input.v1",
    outcomeContract: "semantic-value.v1",
    terminal: true
  });
  admit.execution.configuration = {
    kind: "invoke-port",
    portId: "admit",
    binding: {
      platformCapabilityId: "sda-schema-contract-admission.v1",
      configuration: { expression: { op: "literal", value: { admitted: true } } }
    }
  };
  const source = graph("native-admission", admit, [admit], []);
  source.requiredProviderSlots = [{
    slotId: "slot:cell:admit", cellId: "cell:admit",
    mechanicId: "sda-schema-contract-admission.v1", profileConstraints: ["profile-bound"]
  }];
  const schema = { type: "object", required: ["value"], additionalProperties: false,
    properties: { value: { type: "string", minLength: 1 } } };
  const plan = {
    executionEmbodimentPlanType: "consumer-execution-embodiment-plan.v3",
    target: "node",
    canonicalGraph: source,
    canonicalGraphDigest: canonicalGraphDigest(source),
    contractCatalog: { contracts: { "input.v1": {
      schema, schemaDigest: crypto.createHash("sha256").update(JSON.stringify(schema)).digest("hex") } } }
  };
  const configuration = { targetId: "node", overlayBindings: [] };
  const accepted = await executeSemanticExecutionGraph(configuration, { plan, input: { value: "ok" } });
  assert.equal(accepted.disposition, "completed");
  assert.deepEqual(accepted.outcome, { admitted: true });
  const rejected = await executeSemanticExecutionGraph(configuration, { plan, input: { value: 7 } });
  assert.equal(rejected.disposition, "rejected");
  assert.equal(rejected.outcomeVariant, "INPUT_REJECTED");
});
