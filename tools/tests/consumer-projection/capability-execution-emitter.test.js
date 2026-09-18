"use strict";

const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");

const REPO_ROOT = path.resolve(__dirname, "../../..");
const DIST_ROOT = path.join(REPO_ROOT, "artifacts", "tools", "dist");
const TEST_WORKSPACE = fs.mkdtempSync(path.join(os.tmpdir(), "sda-capability-emitter-"));
process.once("exit", () => {
  try { fs.rmSync(TEST_WORKSPACE, { recursive: true, force: true }); } catch { /* cleanup only */ }
});

async function loadModule(relativePath) {
  return import(pathToFileURL(path.join(DIST_ROOT, ...relativePath.split("/"))).href);
}

function schema(contractId, body) {
  const schema = { $id: `https://schemas.scenario-driven.dev/consumer/${contractId}.schema.json`, ...body };
  return {
    contractId,
    schemaRef: `${contractId}.schema.json`,
    schemaId: schema.$id,
    schemaDigest: crypto.createHash("sha256").update(JSON.stringify(schema)).digest("hex"),
    schema
  };
}

function transformationExpression() {
  return {
    op: "let",
    bindings: {
      normalized: {
        op: "lower-case",
        value: { op: "trim", value: { op: "path", from: "root", path: "symbol" } }
      }
    },
    value: {
      op: "object",
      fields: {
        symbol: { op: "path", from: "normalized", path: "" },
        positives: {
          op: "filter",
          from: { op: "path", from: "root", path: "amounts" },
          as: "amount",
          where: { op: "greater-than", left: { op: "path", from: "amount", path: "" }, right: { op: "literal", value: 0 } }
        },
        count: { op: "length", value: { op: "path", from: "root", path: "amounts" } },
        fingerprint: { op: "sha256", value: { op: "json-stringify", value: { op: "path", from: "normalized", path: "" } } },
        unique: { op: "unique", value: { op: "path", from: "root", path: "tags" } },
        message: { op: "format", template: "evidence:{symbol}", values: { symbol: { op: "path", from: "normalized", path: "" } } },
        exchangeCount: { op: "path", from: "input", path: "exchangeCount" }
      }
    }
  };
}

function representativeSources() {
  return {
    capability: { capabilityId: "representative-capability", rootScenarioId: "resolve" },
    scenarios: [{
      scenarioId: "resolve",
      name: "resolve",
      input: { inputId: "resolve-input", contract: { contractId: "intent.v1" } },
      event: { eventId: "resolve-event", executionAuthorityId: "resolve.v1" },
      outcome: { outcomeId: "resolve-outcome", contract: { contractId: "resolved.v1" }, terminal: true },
      gherkin: {
        given: { semanticRef: "resolve.given", text: "an intent is admitted" },
        when: { semanticRef: "resolve.when", text: "the event executes" },
        then: { semanticRef: "resolve.then", text: "the outcome is established" }
      }
    }],
    transitions: [],
    executionAuthorities: [{
      id: "resolve.v1",
      owningScenarioId: "resolve",
      operations: [
        { operationId: "credential", kind: "invoke-port", portId: "credential-port", outcomeContractId: "semantic-value.v1" },
        { operationId: "exchange", kind: "invoke-port", portId: "exchange-port", outcomeContractId: "semantic-value.v1" },
        { operationId: "transform", kind: "invoke-port", portId: "transform-port", outcomeContractId: "resolved.v1" }
      ]
    }],
    interfaceAuthority: {
      interfaceAuthorityType: "consumer-interface-authority.v1",
      contractValidatorCapabilityId: "sda-schema-contract-admission.v1",
      interfaces: [{ interfaceId: "representative-cli", kind: "cli", rootScenarioId: "resolve", platformCapabilityId: "sda-json-cli.v1" }],
      portBindings: [
        {
          portId: "credential-port",
          platformCapabilityId: "sda-external-credential-reference-binding-port.v1",
          configuration: {}
        },
        {
          portId: "exchange-port",
          platformCapabilityId: "sda-governed-http-exchange-port.v1",
          configuration: {}
        },
        {
          portId: "transform-port",
          platformCapabilityId: "sda-authority-transformation-port.v1",
          configuration: { expression: transformationExpression() }
        }
      ],
      projectionBindings: []
    },
    contractAuthorities: {
      authorityType: "consumer-contract-authorities.v1",
      contracts: {
        "intent.v1": schema("intent.v1", {
          type: "object",
          required: ["symbol", "amounts"],
          properties: { symbol: { type: "string" }, amounts: { type: "array" }, tags: { type: "array" } }
        }),
        "resolved.v1": schema("resolved.v1", { type: "object" })
      }
    },
    sourceRefs: ["capability.authority.json", "semantic-graph.authority.json", "execution-authorities.authority.json", "interfaces.authority.json"]
  };
}

function representativeFixtures() {
  return {
    fixtureType: "consumer-capability-fixtures.v1",
    portOutcomes: {
      "credential-port": { credentialBindingEvidence: { disposition: "BOUND", opaqueBindingId: "fixture-binding" } },
      "exchange-port": { status: "ADMITTED", output: { disposition: "offline", exchangeCount: 0 } }
    },
    fixtures: [
      {
        fixtureId: "representative-compiled-body",
        input: { symbol: "  QQQ  ", amounts: [21, -7, 4], tags: ["alpha", "alpha", "beta"] },
        expected: {
          disposition: "terminated",
          scenarioSequence: ["resolve"],
          outcomeVariant: "TERMINAL",
          outcomeAssertions: [
            { conditionId: "symbol-normalized", path: "symbol", operator: "equals", value: "qqq" },
            { conditionId: "positive-amounts", path: "positives", operator: "equals", value: [21, 4] },
            { conditionId: "amount-count", path: "count", operator: "equals", value: 3 },
            { conditionId: "unique-tags", path: "unique", operator: "equals", value: ["alpha", "beta"] },
            { conditionId: "fingerprint", path: "fingerprint", operator: "equals", value: crypto.createHash("sha256").update(JSON.stringify("qqq")).digest("hex") },
            { conditionId: "message", path: "message", operator: "equals", value: "evidence:qqq" },
            { conditionId: "input-scope", path: "exchangeCount", operator: "equals", value: 0 }
          ]
        }
      },
      {
        fixtureId: "representative-graph-outcome",
        input: { symbol: "QQQ", amounts: [1], tags: [] },
        graphOutcomes: {
          resolve: { outcomeValue: { status: "EQUITY_RESOLVED", evidence: "graph-outcome" }, outcomeVariant: "EQUITY_RESOLVED" }
        },
        expected: {
          disposition: "terminated",
          scenarioSequence: ["resolve"],
          outcomeVariant: "EQUITY_RESOLVED",
          outcomeAssertions: [
            { conditionId: "graph-outcome", path: "evidence", operator: "equals", value: "graph-outcome" }
          ]
        }
      }
    ]
  };
}

let cached;

async function representative() {
  if (cached) return cached;
  const { ConsumerExecutionEmbodimentCompiler } = await loadModule("consumer-projection/application/consumer-execution-embodiment-compiler.js");
  const { MechanicRegistry } = await loadModule("consumer-projection/projection/mechanic-registry.js");
  const { CapabilityExecutionEmitter } = await loadModule("consumer-projection/projection/node/capability-execution-emitter.js");
  const registry = MechanicRegistry.load(REPO_ROOT, "node");
  const sources = representativeSources();
  const query = {
    capabilityId: sources.capability.capabilityId,
    authorityGraph: { ...sources, rootScenarioId: sources.capability.rootScenarioId },
    mechanicResolution: { projectionTarget: "node", resolutions: [] }
  };
  const capabilityAuthority = { capabilityId: sources.capability.capabilityId, authorityType: "representative-capability-authority.v1" };
  const plan = new ConsumerExecutionEmbodimentCompiler().compileV3(query, "node", capabilityAuthority, undefined, { registry });
  const files = new CapabilityExecutionEmitter().emit({
    repositoryRoot: REPO_ROOT,
    workspaceRoot: TEST_WORKSPACE,
    plan,
    registry,
    fixtures: representativeFixtures(),
    interfaceAuthority: sources.interfaceAuthority,
    sourcePointers: ["consumer-workspace.authority.json"]
  });
  cached = { plan, files, registry, fixtures: representativeFixtures() };
  return cached;
}

function fileContent(files, relativePath) {
  const file = files.find((candidate) => candidate.relativePath === relativePath);
  assert.ok(file, relativePath);
  return file.content;
}

function writeProjection(directory, files, fixtures) {
  for (const file of files) {
    const destination = path.join(directory, ...file.relativePath.split("/"));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, file.content, "utf8");
  }
  const fixturesDestination = path.join(directory, "fixtures", "fixtures.json");
  fs.mkdirSync(path.dirname(fixturesDestination), { recursive: true });
  fs.writeFileSync(fixturesDestination, JSON.stringify(fixtures, null, 2), "utf8");
}

const TIMING_FIELDS = Object.freeze(["startedAt", "completedAt", "durationMilliseconds"]);

// Every projected testimony record must carry the kernel schedulers' timing
// fields with finite, ordered values. Missing timing is a defect, never a
// silently defaulted value.
function assertCompleteTiming(graphExecution, label) {
  const records = [
    ...(graphExecution.cellTestimony ?? []).map((record) => ({ recordType: "cell", subject: record.cellId, ...record })),
    ...(graphExecution.edgeTestimony ?? []).map((record) => ({ recordType: "edge", subject: record.edgeId, ...record })),
    ...(graphExecution.resolverTestimony ?? []).map((record) => ({ recordType: "pattern", subject: record.patternId, ...record }))
  ];
  assert.ok(records.length > 0, `${label}: testimony is empty`);
  for (const entry of records) {
    const started = Date.parse(entry.startedAt);
    const completed = Date.parse(entry.completedAt);
    assert.ok(typeof entry.startedAt === "string" && Number.isFinite(started), `${label}: ${entry.recordType} ${entry.subject} startedAt`);
    assert.ok(typeof entry.completedAt === "string" && Number.isFinite(completed), `${label}: ${entry.recordType} ${entry.subject} completedAt`);
    assert.ok(completed >= started, `${label}: ${entry.recordType} ${entry.subject} completedAt precedes startedAt`);
    assert.ok(typeof entry.durationMilliseconds === "number" && Number.isFinite(entry.durationMilliseconds) &&
      entry.durationMilliseconds >= 0, `${label}: ${entry.recordType} ${entry.subject} durationMilliseconds`);
  }
  return records.length;
}

// The cross-target timing parity digest: the declared timing member names carried
// by every cell/edge/pattern record. It is independent of the plan, so the same
// digest across targets proves the testimony timing shape is one contract.
function timingShapeDigest(graphExecution) {
  const shape = (records) => (records ?? []).map((record) =>
    TIMING_FIELDS.filter((field) => Object.hasOwn(record, field)));
  return `sha256:${crypto.createHash("sha256").update(JSON.stringify({
    cells: shape(graphExecution.cellTestimony),
    edges: shape(graphExecution.edgeTestimony),
    patterns: shape(graphExecution.resolverTestimony)
  })).digest("hex")}`;
}

// The cross-target timing contract digest, recorded once: every projected
// target stamps the kernel schedulers' three timing fields on every cell and
// edge record. The same digest asserted from node, python and csharp is the
// cross-target parity proof for the timing shape.
const TIMING_CONTRACT_DIGEST = "sha256:42e174b9a01f2dce39523856a8cbe9e21395bf2a76fa99fb9cfda33448988cb9";

function timingContractDigest(graphExecution) {
  const declared = (records) => [...new Set((records ?? []).flatMap((record) =>
    TIMING_FIELDS.filter((field) => Object.hasOwn(record, field))))].sort();
  return `sha256:${crypto.createHash("sha256").update(JSON.stringify({
    cells: declared(graphExecution.cellTestimony),
    edges: declared(graphExecution.edgeTestimony)
  })).digest("hex")}`;
}

// Resolver testimony is the node-emitted pattern-execution-testimony.v1 record
// shape. Every projected target must carry the declared fields; groupId is the
// only optional member, present when the resolver anchored a route group.
const RESOLVER_TESTIMONY_FIELDS = Object.freeze([
  "testimonyType", "patternType", "patternId", "startedAt", "completedAt", "durationMilliseconds", "logicalOrder"
]);
const RESOLVER_TESTIMONY_OPTIONAL_FIELDS = Object.freeze(["groupId"]);

function assertResolverTestimonyShape(graphExecution, label) {
  const records = graphExecution.resolverTestimony;
  assert.ok(Array.isArray(records), `${label}: resolverTestimony is an array`);
  for (const record of records) {
    assert.equal(record.testimonyType, "pattern-execution-testimony.v1", `${label}: ${record.patternId} testimonyType`);
    for (const field of RESOLVER_TESTIMONY_FIELDS) {
      assert.ok(Object.hasOwn(record, field), `${label}: ${record.patternId} omits ${field}`);
    }
    for (const field of Object.keys(record)) {
      assert.ok(RESOLVER_TESTIMONY_FIELDS.includes(field) || RESOLVER_TESTIMONY_OPTIONAL_FIELDS.includes(field),
        `${label}: ${record.patternId} carries undeclared '${field}'`);
    }
    const started = Date.parse(record.startedAt);
    const completed = Date.parse(record.completedAt);
    assert.ok(Number.isFinite(started) && Number.isFinite(completed) && completed >= started,
      `${label}: ${record.patternId} timing`);
    assert.ok(Number.isInteger(record.logicalOrder), `${label}: ${record.patternId} logicalOrder`);
  }
  return records;
}

function resolverTestimonyShape(graphExecution) {
  return [...new Set((graphExecution.resolverTestimony ?? []).flatMap((record) => Object.keys(record)))].sort();
}

// The shared projected fixtures are the chaining plan's fixtures: node, python
// and csharp execute the same canonical path for them, so their observed path
// digests, canonical cell-id sets and resolver testimony shapes are directly
// comparable. The resolver testimony key union is fixture-independent and is
// compared across every target that produced records.
const crossTargetEvidence = new Map();

function observedCellIds(graphExecution) {
  return [...new Set((graphExecution.cellTestimony ?? []).map((record) => record.cellId))].sort();
}

function recordCrossTargetEvidence(target, fixtureId, execution, canonicalCellIds) {
  const graphExecution = execution?.graphExecution ?? {};
  assertResolverTestimonyShape(graphExecution, `${target}: ${fixtureId}`);
  const digest = graphExecution.observedPathDigest;
  assert.match(digest, /^sha256:[0-9a-f]{64}$/, `${target}: ${fixtureId} observedPathDigest`);
  const cellIds = observedCellIds(graphExecution);
  if (canonicalCellIds !== undefined) {
    const declared = new Set(canonicalCellIds);
    const foreign = cellIds.filter((cellId) => !declared.has(cellId));
    assert.deepEqual(foreign, [], `${target}: ${fixtureId} observed cell ids are canonical`);
  }
  const evidence = crossTargetEvidence.get(target) ?? { digests: new Map(), shapes: new Set(), cellIds: new Map() };
  const previous = evidence.digests.get(fixtureId);
  if (previous !== undefined) assert.equal(digest, previous, `${target}: ${fixtureId} observedPathDigest is deterministic`);
  evidence.digests.set(fixtureId, digest);
  const previousCellIds = evidence.cellIds.get(fixtureId);
  if (previousCellIds !== undefined) {
    assert.deepEqual(cellIds, previousCellIds, `${target}: ${fixtureId} observed cell ids are deterministic`);
  }
  evidence.cellIds.set(fixtureId, cellIds);
  for (const field of resolverTestimonyShape(graphExecution)) evidence.shapes.add(field);
  crossTargetEvidence.set(target, evidence);
}

function recordResolverTestimonyShape(target, graphExecution) {
  const evidence = crossTargetEvidence.get(target) ?? { digests: new Map(), shapes: new Set(), cellIds: new Map() };
  for (const field of resolverTestimonyShape(graphExecution)) evidence.shapes.add(field);
  crossTargetEvidence.set(target, evidence);
}

function assertSidecars(files) {
  for (const file of files) {
    assert.equal(file.content.includes("graph-v1-compatibility-provider"), false, file.relativePath);
  }
  const carrierFile = files.find((file) => file.relativePath === "node/capability-carrier.json");
  const patternFile = files.find((file) => file.relativePath === "node/execution-patterns.json");
  const operationsFile = files.find((file) => file.relativePath === "node/execution-operations.json");
  assert.ok(carrierFile && carrierFile.content.length > 500, "capability carrier sidecar is non-trivial");
  assert.ok(patternFile && patternFile.content.length > 100, "execution pattern sidecar is non-trivial");
  assert.ok(operationsFile && operationsFile.content.length > 500, "execution operations sidecar is non-trivial");
  const carrier = JSON.parse(carrierFile.content);
  assert.equal(carrier.carrierType, "fractal-execution-carrier.v1");
  assert.ok(Array.isArray(carrier.eventExecutionProjections) && carrier.eventExecutionProjections.length > 0);
  const patterns = JSON.parse(patternFile.content);
  assert.equal(patterns.catalogType, "execution-pattern-catalog.v1");
  assert.ok(Array.isArray(patterns.patterns) && patterns.patterns.length > 0);
  const operationsDocument = JSON.parse(operationsFile.content);
  assert.equal(operationsDocument.documentType, "capability-execution-operations.v1");
  assert.ok(Array.isArray(operationsDocument.operations) && operationsDocument.operations.length > 0);
  for (const operation of operationsDocument.operations) {
    assert.equal(typeof operation.operationId, "string", "operationId");
    assert.equal(typeof operation.cellId, "string", "cellId");
    assert.equal(typeof operation.altitude, "string", "altitude");
    assert.equal(typeof operation.mechanicId, "string", "mechanicId");
    if (operation.providerModule !== undefined) {
      assert.ok(fs.existsSync(path.join(REPO_ROOT, operation.providerModule)), operation.providerModule);
      assert.ok(typeof operation.providerExport === "string" && operation.providerExport.length > 0, operation.operationId);
    } else {
      assert.equal(typeof operation.composition, "string", operation.operationId);
    }
  }
  for (const file of [carrierFile, patternFile, operationsFile]) {
    assert.match(file.digest, /^sha256:[0-9a-f]{64}$/, file.relativePath);
    assert.ok(file.sourcePointers.length > 0, file.relativePath);
  }
  const body = fileContent(files, "node/capability-execution.generated.mjs");
  assert.ok(body.includes("./capability-carrier.json"), "body references the carrier sidecar by path");
  assert.ok(body.includes("./execution-patterns.json"), "body references the pattern sidecar by path");
  assert.equal(body.includes("canonicalGraph"), false, "body embeds no canonical graph");
  assert.equal(body.includes("realizationOverlay"), false, "body embeds no realization overlay");
  assert.equal(body.includes("bindingAuthorities"), false, "body embeds no binding authorities");
  assert.equal(body.includes("\"carrierType\""), false, "body embeds no carrier literal");
  assert.equal(body.includes("\"catalogType\""), false, "body embeds no catalog literal");
  const operationsModule = fileContent(files, "node/capability-operations.generated.mjs");
  assert.ok(operationsModule.includes("./execution-operations.json"), "operations module references the descriptor sidecar by path");
  assert.ok(operationsModule.includes("export function operation0"), "operations module exports one function per operation");
  return { carrier, patterns, operations: operationsDocument };
}

test("the emitted body realizes every slot without a compatibility provider", async () => {
  const { plan, files, registry } = await representative();
  assert.ok(plan.realizationOverlay.providerBindings.length > 0);
  assert.equal(JSON.stringify(plan).includes("graph-v1-compatibility-provider"), false);
  for (const binding of plan.realizationOverlay.providerBindings) {
    const cell = plan.canonicalGraph.cells.find((candidate) => candidate.cellId === binding.cellId);
    const resolution = registry.resolve(binding.mechanicId, cell && cell.execution.configuration);
    const moduleRelative = resolution.profileModule || resolution.portModule;
    assert.ok(moduleRelative.length > 0, binding.mechanicId);
    assert.ok(fs.existsSync(path.join(REPO_ROOT, moduleRelative)), moduleRelative);
    const implementationPath = binding.implementationRef.split("#")[0];
    assert.ok(fs.existsSync(path.join(REPO_ROOT, implementationPath)), binding.implementationRef);
  }
  assert.ok(files.some((file) => file.relativePath === "node/capability-execution.generated.mjs"));
  assert.ok(files.some((file) => file.relativePath === "node/capability-runtime.generated.mjs"));
  assert.ok(files.some((file) => file.relativePath === "node/capability.projected.test.mjs"));
  assert.ok(files.some((file) => file.relativePath === "node/representative-cli.generated.mjs"));
  const sidecars = assertSidecars(files);
  assert.equal(sidecars.operations.operations.length, plan.canonicalGraph.requiredProviderSlots.length);
  for (const file of files) {
    assert.match(file.digest, /^sha256:[0-9a-f]{64}$/, file.relativePath);
    assert.ok(file.sourcePointers.length > 0, file.relativePath);
    assert.equal(file.digest, `sha256:${crypto.createHash("sha256").update(file.content).digest("hex")}`, file.relativePath);
  }
  const body = files.find((file) => file.relativePath === "node/capability-execution.generated.mjs").content;
  for (const line of body.split("\n").filter((candidate) => candidate.startsWith("import "))) {
    assert.equal(line.includes("semantic-transformation-evaluator"), false, line);
    assert.equal(line.includes("semantic-execution-graph-mechanic-provider"), false, line);
    assert.equal(line.includes("admitted-consumer-platform"), false, line);
  }
});

test("an unresolved mechanic is a hard refusal", async () => {
  const { registry } = await representative();
  assert.throws(
    () => registry.resolve("sda-unresolved-mechanic.v1"),
    /CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: 'sda-unresolved-mechanic\.v1'/
  );
  const { emitExpression } = await loadModule("consumer-projection/projection/expression-emitter.js");
  assert.throws(
    () => emitExpression({ op: "undeclared-operation" }),
    /CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: 'undeclared-operation'/
  );
});

test("compiled expressions reproduce the declared mechanic vectors", async () => {
  const { emitExpression, expressionPrelude } = await loadModule("consumer-projection/projection/expression-emitter.js");
  const { valueAt } = await import(pathToFileURL(path.join(
    REPO_ROOT, "languages", "typescript", "runtimes", "node", "native-mechanic-primitives.mjs"
  )).href);
  const prelude = expressionPrelude();
  const vectorRoot = path.join(REPO_ROOT, "conformance", "execution-graph", "mechanics");
  let vectors = 0;
  for (const file of fs.readdirSync(vectorRoot).filter((name) => name.endsWith(".v1")).sort()) {
    const corpus = JSON.parse(fs.readFileSync(path.join(vectorRoot, file), "utf8"));
    for (const vector of corpus.vectors) {
      const { expression } = emitExpression(vector.expression);
      const evaluate = new Function("scope", "valueAt", "crypto", `${prelude}\nreturn (${expression});`);
      let observed;
      let refusal = null;
      try {
        observed = evaluate(vector.scope, valueAt, crypto);
      } catch (error) {
        refusal = error && error.code ? error.code : error && error.constructor ? error.constructor.name : "THROWN";
      }
      if (vector.outcome.notAdmitted !== undefined) {
        assert.ok(refusal !== null || observed === vector.outcome.notAdmitted, `${file}: ${vector.label}`);
      } else {
        assert.equal(refusal, null, `${file}: ${vector.label} refused with ${refusal}`);
        assert.deepEqual(observed, vector.outcome.value, `${file}: ${vector.label}`);
      }
      vectors += 1;
    }
  }
  assert.ok(vectors >= 40, `expected the declared vector corpus, observed ${vectors}`);
});

test("the emitted body runs the fixture to termination offline", async () => {
  const { files, fixtures } = await representative();
  const projected = path.join(TEST_WORKSPACE, "projected");
  writeProjection(projected, files, fixtures);
  const runtime = await import(pathToFileURL(path.join(projected, "node", "capability-runtime.generated.mjs")).href);
  const execution = await runtime.runFixture("representative-compiled-body");
  assert.equal(execution.disposition, "terminated", JSON.stringify(execution.graphExecution && execution.graphExecution.outcome));
  assert.equal(execution.graphExecution.outcomeVariant, "TERMINAL");
  assert.equal(execution.outcome.symbol, "qqq");
  assert.deepEqual(execution.outcome.positives, [21, 4]);
  assert.equal(execution.outcome.count, 3);
  assert.equal(execution.outcome.message, "evidence:qqq");
  const conformance = runtime.conformance(execution);
  assert.equal(conformance.admissionDisposition, "ADMITTED", JSON.stringify(conformance.findings));
  const graphOutcome = await runtime.runFixture("representative-graph-outcome");
  assert.equal(graphOutcome.disposition, "terminated");
  assert.equal(graphOutcome.graphExecution.outcomeVariant, "EQUITY_RESOLVED");
  assert.equal(graphOutcome.outcome.evidence, "graph-outcome");
  const generatedTest = path.join(projected, "node", "capability.projected.test.mjs");
  const generated = spawnSync(process.execPath, ["--test", generatedTest], {
    cwd: path.join(projected, "node"),
    encoding: "utf8"
  });
  assert.equal(generated.status, 0, `${generated.stdout}\n${generated.stderr}`);
});

let cachedNodeCodegen;

async function representativeCodegenNode() {
  if (cachedNodeCodegen) return cachedNodeCodegen;
  const { plan, registry } = await representative();
  const { CapabilityExecutionEmitter } = await loadModule("consumer-projection/projection/node/capability-execution-emitter.js");
  const files = new CapabilityExecutionEmitter().emit({
    repositoryRoot: REPO_ROOT,
    workspaceRoot: TEST_WORKSPACE,
    plan,
    registry,
    fixtures: representativeFixtures(),
    interfaceAuthority: representativeSources().interfaceAuthority,
    sourcePointers: ["consumer-workspace.authority.json"],
    codegenPatterns: ["sequence", "selection"]
  });
  cachedNodeCodegen = { plan, files, registry };
  return cachedNodeCodegen;
}

test("a node codegen projection runs to the execute-mode outcome", async () => {
  const execute = await representative();
  const codegen = await representativeCodegenNode();
  const patterns = JSON.parse(fileContent(codegen.files, "node/execution-patterns.json"));
  const codegenPatterns = patterns.patterns.filter((pattern) => pattern.mode === "codegen");
  assert.ok(codegenPatterns.some((pattern) => pattern.patternType === "sequence"));
  assert.ok(codegenPatterns.every((pattern) => pattern.patternType === "sequence" || pattern.patternType === "selection"));
  const body = fileContent(codegen.files, "node/capability-execution.generated.mjs");
  assert.ok(body.includes("codegenPatternById"));
  assert.equal(body.includes("executeSequence"), false);
  const executeDir = path.join(TEST_WORKSPACE, "codegen-parity-execute-node");
  const codegenDir = path.join(TEST_WORKSPACE, "codegen-parity-node");
  writeProjection(executeDir, execute.files, execute.fixtures);
  writeProjection(codegenDir, codegen.files, execute.fixtures);
  const executeRuntime = await import(pathToFileURL(path.join(executeDir, "node", "capability-runtime.generated.mjs")).href);
  const codegenRuntime = await import(pathToFileURL(path.join(codegenDir, "node", "capability-runtime.generated.mjs")).href);
  assert.deepEqual(codegenRuntime.fixtureIds, executeRuntime.fixtureIds);
  for (const fixtureId of codegenRuntime.fixtureIds) {
    const [observed, expected] = [await codegenRuntime.runFixture(fixtureId), await executeRuntime.runFixture(fixtureId)];
    assert.equal(observed.disposition, expected.disposition, fixtureId);
    assert.equal(observed.graphExecution.outcomeVariant, expected.graphExecution.outcomeVariant, fixtureId);
    assert.deepEqual(observed.outcome, expected.outcome, fixtureId);
  }
});

test("the published consumer manifest carries per-file digest and sourcePointers", async () => {
  const { NodeConsumerProjectionArtifactStore } = await loadModule("adapters/consumer-projection/node-consumer-projection-artifact-store.js");
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sda-projection-manifest-"));
  try {
    const content = "// GENERATED CAPABILITY RUNTIME. Do not hand-edit.\nexport const executeCapability = () => {};\n";
    const plan = {
      planType: "consumer-projection-plan.v1",
      workspaceRoot,
      outputDirectory: "projected",
      targets: ["node"],
      preserveUntargeted: false,
      authorityRefs: ["consumer-workspace.authority.json"],
      admittedPlatformCapabilityIds: [],
      files: [{
        relativePath: "node/capability-runtime.generated.mjs",
        content,
        digest: `sha256:${crypto.createHash("sha256").update(content).digest("hex")}`,
        sourcePointers: ["capability.authority.json"],
        target: "node"
      }]
    };
    new NodeConsumerProjectionArtifactStore(REPO_ROOT).publish(plan);
    const manifest = JSON.parse(fs.readFileSync(path.join(workspaceRoot, "projected", "projection-manifest.json"), "utf8"));
    const entry = manifest.files.find((file) => file.path === "node/capability-runtime.generated.mjs");
    assert.ok(entry);
    assert.equal(entry.digest, plan.files[0].digest);
    assert.deepEqual(entry.sourcePointers, ["capability.authority.json"]);
  } finally {
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
  }
});

test("full mechanics projects the checked-in generic capability through publication", async () => {
  const { createReferenceWorkspace } = require("./reference-workspace.cjs");
  const workspaceRoot = createReferenceWorkspace();
  const { projectConsumerCapability } = await loadModule("interfaces/consumer-projection/project.js");
  const projection = await projectConsumerCapability(workspaceRoot, {
    repositoryRoot: REPO_ROOT,
    projectionTargets: ["node"],
    fullMechanics: true
  });
  const runtimePath = path.join(projection.outDir, "node", "capability-runtime.generated.mjs");
  assert.ok(fs.existsSync(runtimePath));
  const manifest = JSON.parse(fs.readFileSync(path.join(projection.outDir, "projection-manifest.json"), "utf8"));
  const nodeFile = manifest.files.find((file) => file.path === "node/capability-execution.generated.mjs");
  assert.ok(nodeFile && nodeFile.digest && nodeFile.sourcePointers.length > 0);
  assertSidecars(projection.plan.files);
  const runtime = await import(pathToFileURL(runtimePath).href);
  const execution = await runtime.runFixture("generic-happy-path");
  assert.equal(execution.disposition, "terminated", JSON.stringify(execution.graphExecution && execution.graphExecution.outcome));
  assert.equal(execution.outcome.value, "scenario-b-outcome");
  const conformance = runtime.conformance(execution);
  assert.equal(conformance.admissionDisposition, "ADMITTED", JSON.stringify(conformance.findings));
});

// Live outcomes vary by fetch time, but every target must produce the live
// result when the credential is available: never one target resolving and
// another falling back to provider-unavailable.
function assertLiveResolution(result) {
  if (!process.env.RAPID_API_KEY) return;
  const payload = result?.outcome?.payload;
  assert.ok(payload, `live payload missing: ${JSON.stringify(result?.outcome)}`);
  assert.equal(payload.symbol, "QQQ");
  assert.equal(typeof payload.observedPrice, "number", `live price missing: ${JSON.stringify(result?.outcome)}`);
  assert.ok(typeof payload.sourceAttribution === "string" && payload.sourceAttribution.length > 0,
    `live attribution missing: ${JSON.stringify(result?.outcome)}`);
}

test("the estate equity plan executes the emitted body end-to-end", {
  skip: process.env.SFX_EMBODY_ROOT ? false : "SFX_EMBODY_ROOT is not set"
}, async () => {
  const workspace = path.join(process.env.SFX_EMBODY_ROOT, "embodiments", "resolve-equity-market-price-evidence");
  const { projectConsumerCapability } = await loadModule("interfaces/consumer-projection/project.js");
  const projection = await projectConsumerCapability(workspace, {
    repositoryRoot: REPO_ROOT,
    projectionTargets: ["node"],
    fullMechanics: true
  });
  const { MechanicRegistry } = await loadModule("consumer-projection/projection/mechanic-registry.js");
  const registry = MechanicRegistry.load(REPO_ROOT, "node");
  const graphPlan = JSON.parse(fs.readFileSync(path.join(
    projection.outDir, "execution-plans", "consumer-execution-plan.node.v3.json"
  ), "utf8"));
  assert.equal(JSON.stringify(projection.plan).includes("graph-v1-compatibility-provider"), false);
  assert.equal(JSON.stringify(graphPlan).includes("graph-v1-compatibility-provider"), false);
  for (const binding of graphPlan.realizationOverlay.providerBindings) {
    assert.notEqual(binding.implementationRef, "graph-v1-compatibility-provider", binding.mechanicId);
    const implementationPath = binding.implementationRef.split("#")[0];
    assert.ok(fs.existsSync(path.join(REPO_ROOT, implementationPath)), binding.implementationRef);
  }
  for (const slot of graphPlan.canonicalGraph.requiredProviderSlots) {
    const cell = graphPlan.canonicalGraph.cells.find((candidate) => candidate.cellId === slot.cellId);
    const resolution = registry.resolve(slot.mechanicId, cell && cell.execution.configuration);
    const moduleRelative = resolution.profileModule || resolution.portModule;
    if (resolution.sourceUnit === "composition") {
      assert.equal(moduleRelative, "", `${slot.mechanicId} is a composition`);
      continue;
    }
    assert.ok(moduleRelative.length > 0, slot.mechanicId);
    assert.ok(fs.existsSync(path.join(REPO_ROOT, moduleRelative)), moduleRelative);
    assert.ok((resolution.profileExport || resolution.portExport).length > 0, slot.mechanicId);
  }
  assertSidecars(projection.plan.files);
  const manifest = JSON.parse(fs.readFileSync(path.join(projection.outDir, "projection-manifest.json"), "utf8"));
  for (const relativePath of [
    "node/capability-carrier.json",
    "node/execution-patterns.json",
    "node/execution-operations.json",
    "node/capability-operations.generated.mjs",
    "node/capability-execution.generated.mjs",
    "node/capability-runtime.generated.mjs",
    "node/capability.projected.test.mjs"
  ]) {
    const manifestEntry = manifest.files.find((file) => file.path === relativePath);
    const planned = projection.plan.files.find((file) => file.relativePath === relativePath);
    assert.ok(planned, relativePath);
    assert.match(planned.digest, /^sha256:[0-9a-f]{64}$/, relativePath);
    assert.ok(planned.sourcePointers.length > 0, relativePath);
    assert.ok(manifestEntry, relativePath);
    assert.equal(manifestEntry.digest, planned.digest, relativePath);
    assert.deepEqual(manifestEntry.sourcePointers, planned.sourcePointers, relativePath);
  }
  const runtime = await import(pathToFileURL(path.join(projection.outDir, "node", "capability-runtime.generated.mjs")).href);
  const execution = await runtime.runFixture("equity-qqq-evidence-resolves");
  assert.equal(execution.disposition, "terminated");
  assert.equal(execution.graphExecution.outcomeVariant, "EQUITY_MARKET_PRICE_EVIDENCE_RESOLVED");
  assertLiveResolution(execution);
  const conformance = runtime.conformance(execution);
  assert.equal(conformance.admissionDisposition, "ADMITTED", JSON.stringify(conformance.findings));
});

let cachedCsharp;

async function csharpRepresentative() {
  if (cachedCsharp) return cachedCsharp;
  const { ConsumerExecutionEmbodimentCompiler } = await loadModule("consumer-projection/application/consumer-execution-embodiment-compiler.js");
  const { CsharpMechanicRegistry } = await loadModule("consumer-projection/projection/csharp/mechanic-registry.js");
  const { CsharpCapabilityExecutionEmitter } = await loadModule("consumer-projection/projection/csharp/capability-execution-emitter.js");
  const registry = CsharpMechanicRegistry.load(REPO_ROOT);
  const sources = representativeSources();
  const query = {
    capabilityId: sources.capability.capabilityId,
    authorityGraph: { ...sources, rootScenarioId: sources.capability.rootScenarioId },
    mechanicResolution: { projectionTarget: "csharp", resolutions: [] }
  };
  const capabilityAuthority = { capabilityId: sources.capability.capabilityId, authorityType: "representative-capability-authority.v1" };
  const plan = new ConsumerExecutionEmbodimentCompiler().compileV3(query, "csharp", capabilityAuthority, undefined, { registry });
  const files = new CsharpCapabilityExecutionEmitter().emit({
    repositoryRoot: REPO_ROOT,
    workspaceRoot: TEST_WORKSPACE,
    plan,
    registry,
    fixtures: representativeFixtures(),
    interfaceAuthority: sources.interfaceAuthority,
    sourcePointers: ["consumer-workspace.authority.json"]
  });
  cachedCsharp = { plan, files, registry, sources };
  return cachedCsharp;
}

test("the csharp emitted body realizes every slot without a compatibility provider", async () => {
  const { plan, files } = await csharpRepresentative();
  assert.ok(plan.realizationOverlay.providerBindings.length > 0);
  assert.equal(JSON.stringify(plan).includes("graph-v1-compatibility-provider"), false);
  for (const binding of plan.realizationOverlay.providerBindings) {
    assert.notEqual(binding.implementationRef, "graph-v1-compatibility-provider", binding.mechanicId);
    const implementationPath = binding.implementationRef.split("#")[0];
    assert.ok(fs.existsSync(path.join(REPO_ROOT, implementationPath)), binding.implementationRef);
  }
  for (const relativePath of [
    "csharp/Program.generated.cs",
    "csharp/CapabilityOperations.generated.cs",
    "csharp/ProjectedConsumerCli.generated.cs",
    "csharp/Capability.projected.test.generated.cs",
    "csharp/ProjectedConsumerCli.generated.csproj",
    "csharp/ProjectedConsumerTest.generated.csproj",
    "csharp/capability-carrier.json",
    "csharp/capability-contracts.json",
    "csharp/capability-bindings.json",
    "csharp/execution-patterns.json",
    "csharp/execution-operations.json",
    "csharp/capability-fixtures.json"
  ]) {
    assert.ok(files.some((file) => file.relativePath === relativePath), relativePath);
  }
  for (const file of files) {
    assert.match(file.digest, /^sha256:[0-9a-f]{64}$/, file.relativePath);
    assert.ok(file.sourcePointers.length > 0, file.relativePath);
    assert.equal(file.digest, `sha256:${crypto.createHash("sha256").update(file.content).digest("hex")}`, file.relativePath);
    assert.equal(file.content.includes("graph-v1-compatibility-provider"), false, file.relativePath);
  }
  const body = files.find((file) => file.relativePath === "csharp/Program.generated.cs").content;
  assert.equal(body.includes("AdmittedConsumerPlatform"), false);
  assert.equal(body.includes("SemanticTransformationEngine("), false);
  assert.equal(body.includes("SemanticExecutionGraphScheduler"), false);
  for (const referenced of [
    "capability-carrier.json",
    "capability-contracts.json",
    "capability-bindings.json",
    "execution-patterns.json",
    "execution-operations.json",
    "capability-fixtures.json"
  ]) {
    assert.ok(body.includes(referenced), referenced);
  }
  assert.ok(body.includes("ExecutionPatternResolvers.Execute"));
  assert.ok(body.includes("ExecutionPatternResolvers.ExecuteJoin("));
  assert.ok(body.includes("ProjectedEdgeBindings.Project("));
  assert.ok(body.includes("SemanticContractCatalogAdmission"));
  assert.ok(body.includes("INPUT_REJECTED"));
  assert.ok(body.includes("OUTCOME_REJECTED"));
  assert.ok(body.includes("CapabilityOperations.Invoke("));
  assert.ok(body.includes("GovernedEffectPorts.DispatchAsync("));
  const operations = files.find((file) => file.relativePath === "csharp/CapabilityOperations.generated.cs").content;
  assert.ok(operations.includes("public static class CapabilityOperations"));
  assert.ok(operations.includes("private static JsonNode? Operation0("));
  const carrier = JSON.parse(files.find((file) => file.relativePath === "csharp/capability-carrier.json").content);
  assert.equal(carrier.carrierType, "fractal-execution-carrier.v1");
  assert.equal(carrier.capabilityId, "representative-capability");
  const contracts = JSON.parse(files.find((file) => file.relativePath === "csharp/capability-contracts.json").content);
  assert.equal(contracts.authorityType, "consumer-contract-authorities.v1");
  assert.ok(contracts.contracts["intent.v1"] && contracts.contracts["resolved.v1"]);
  const bindings = JSON.parse(files.find((file) => file.relativePath === "csharp/capability-bindings.json").content);
  assert.deepEqual(bindings, []);
  const patternDocument = JSON.parse(files.find((file) => file.relativePath === "csharp/execution-patterns.json").content);
  assert.equal(patternDocument.catalogType, "execution-pattern-catalog.v1");
  assert.ok(patternDocument.resolvers.some((resolver) => resolver.patternType === "selection" && resolver.mode === "execute"));
  const operationDocument = JSON.parse(files.find((file) => file.relativePath === "csharp/execution-operations.json").content);
  assert.equal(operationDocument.operationCatalogType, "execution-operation-catalog.v1");
  assert.equal(operationDocument.capabilityId, "representative-capability");
  assert.ok(operationDocument.operations.length > 0);
  assert.ok(operationDocument.operations.some((operation) => typeof operation.expression === "object" && operation.expression !== null));
  assert.ok(operationDocument.operations.some((operation) => operation.configuration !== null && operation.expression === null));
  assert.ok(operationDocument.operations.some((operation) => operation.inputContractId === "intent.v1"));
  assert.ok(operationDocument.operations.some((operation) => operation.outcomeContractId === "resolved.v1"));
});

test("the csharp registry refuses unresolved mechanics", async () => {
  const { registry } = await csharpRepresentative();
  assert.throws(
    () => registry.resolve("sda-unresolved-mechanic.v1"),
    /CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: 'sda-unresolved-mechanic\.v1'/
  );
  const { emitCsharpExpression } = await loadModule("consumer-projection/projection/csharp/expression-emitter.js");
  assert.throws(
    () => emitCsharpExpression({ op: "undeclared-operation" }),
    /CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: 'undeclared-operation'/
  );
});

test("the csharp emitted body runs the representative fixtures offline", async () => {
  const { files } = await csharpRepresentative();
  const projected = path.join(TEST_WORKSPACE, "projected");
  for (const file of files) {
    const destination = path.join(projected, ...file.relativePath.split("/"));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, file.content, "utf8");
  }
  const run = spawnSync("dotnet", [
    "run", "--project", path.join(projected, "csharp", "ProjectedConsumerTest.generated.csproj")
  ], { cwd: REPO_ROOT, encoding: "utf8", timeout: 600_000 });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  const results = run.stdout.split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => { try { return JSON.parse(line); } catch { return null; } })
    .filter((value) => value && value.fixtureId);
  assert.equal(results.length, 2);
  const compiled = results.find((entry) => entry.fixtureId === "representative-compiled-body");
  assert.equal(compiled.result.disposition, "terminated");
  assert.equal(compiled.result.outcomeVariant, "TERMINAL");
  assert.equal(compiled.result.outcome.symbol, "qqq");
  assert.deepEqual(compiled.result.outcome.positives, [21, 4]);
  assert.equal(compiled.result.outcome.count, 3);
  assert.equal(compiled.result.outcome.message, "evidence:qqq");
  assert.equal(compiled.result.outcome.exchangeCount, 0);
  const graphOutcome = results.find((entry) => entry.fixtureId === "representative-graph-outcome");
  assert.equal(graphOutcome.result.disposition, "terminated");
  assert.equal(graphOutcome.result.outcomeVariant, "EQUITY_RESOLVED");
  assert.equal(graphOutcome.result.outcome.evidence, "graph-outcome");
});

let cachedCsharpCodegen;

async function csharpCodegenRepresentative() {
  if (cachedCsharpCodegen) return cachedCsharpCodegen;
  const { plan, registry, sources } = await csharpRepresentative();
  const { CsharpCapabilityExecutionEmitter } = await loadModule("consumer-projection/projection/csharp/capability-execution-emitter.js");
  const files = new CsharpCapabilityExecutionEmitter().emit({
    repositoryRoot: REPO_ROOT,
    workspaceRoot: TEST_WORKSPACE,
    plan,
    registry,
    fixtures: representativeFixtures(),
    interfaceAuthority: sources.interfaceAuthority,
    sourcePointers: ["consumer-workspace.authority.json"],
    codegenPatterns: ["sequence", "selection"]
  });
  cachedCsharpCodegen = { plan, files, registry, sources };
  return cachedCsharpCodegen;
}

test("a csharp codegen projection runs to the execute-mode outcome", async () => {
  const { files } = await csharpCodegenRepresentative();
  const patterns = JSON.parse(fileContent(files, "csharp/execution-patterns.json"));
  const codegenPatterns = patterns.patterns.filter((pattern) => pattern.mode === "codegen");
  assert.ok(codegenPatterns.some((pattern) => pattern.patternType === "sequence"));
  assert.ok(codegenPatterns.every((pattern) => pattern.patternType === "sequence" || pattern.patternType === "selection"));
  const body = fileContent(files, "csharp/Program.generated.cs");
  assert.ok(body.includes("ExecutionPatternCodegen"));
  assert.ok(body.includes("RunPattern0("));
  const projected = path.join(TEST_WORKSPACE, "codegen-parity-csharp");
  writeProjection(projected, files, representativeFixtures());
  const run = spawnSync("dotnet", [
    "run", "--project", path.join(projected, "csharp", "ProjectedConsumerTest.generated.csproj")
  ], { cwd: REPO_ROOT, encoding: "utf8", timeout: 600_000 });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  const results = run.stdout.split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => { try { return JSON.parse(line); } catch { return null; } })
    .filter((value) => value && value.fixtureId);
  assert.equal(results.length, 2);
  const compiled = results.find((entry) => entry.fixtureId === "representative-compiled-body");
  assert.equal(compiled.result.disposition, "terminated");
  assert.equal(compiled.result.outcomeVariant, "TERMINAL");
  assert.equal(compiled.result.outcome.symbol, "qqq");
  assert.deepEqual(compiled.result.outcome.positives, [21, 4]);
  assert.equal(compiled.result.outcome.count, 3);
  assert.equal(compiled.result.outcome.message, "evidence:qqq");
  assert.equal(compiled.result.outcome.exchangeCount, 0);
  const graphOutcome = results.find((entry) => entry.fixtureId === "representative-graph-outcome");
  assert.equal(graphOutcome.result.disposition, "terminated");
  assert.equal(graphOutcome.result.outcomeVariant, "EQUITY_RESOLVED");
  assert.equal(graphOutcome.result.outcome.evidence, "graph-outcome");
});

const TOPOLOGY_DIGEST = `sha256:${"a".repeat(64)}`;

function topologyFixtures() {
  const input = { symbol: "QQQ", amounts: [21, 4], tags: [] };
  return {
    fixtureType: "consumer-capability-fixtures.v1",
    portOutcomes: {},
    fixtures: [
      {
        fixtureId: "topology-broadcast-join",
        input,
        expected: { disposition: "terminated", outcomeVariant: "TERMINAL" }
      },
      {
        fixtureId: "topology-failure-route",
        input,
        graphOutcomes: {
          "cell:mechanic:after": { disposition: "failed", outcomeVariant: "FAILURE", outcomeValue: { code: "AFTER_FAILED" } }
        },
        expected: { disposition: "terminated", outcomeVariant: "TERMINAL" }
      },
      {
        fixtureId: "topology-cancellation-route",
        input,
        graphOutcomes: {
          "cell:mechanic:after": { disposition: "cancelled", outcomeVariant: "CANCELLED", outcomeValue: { code: "CANCELLED" } }
        },
        expected: { disposition: "terminated", outcomeVariant: "TERMINAL" }
      },
      {
        fixtureId: "topology-input-rejected",
        input: {},
        expected: { disposition: "rejected", outcomeVariant: "INPUT_REJECTED" }
      },
      {
        fixtureId: "topology-outcome-rejected",
        input,
        graphOutcomes: {
          "cell:mechanic:audit": { outcomeVariant: "SUCCESS", outcomeValue: { nope: true } }
        },
        expected: { disposition: "terminated", outcomeVariant: "OUTCOME_REJECTED" }
      }
    ]
  };
}

function topologyCell(scenarioCell, cellId, configuration, options = {}) {
  return {
    cellId,
    semanticAddress: `representative-capability/scenario/resolve/operation/${cellId}`,
    altitude: "mechanic",
    parentCellId: scenarioCell.cellId,
    input: { portId: `${cellId}:input`, contractId: options.inputContract ?? "semantic-value.v1" },
    execution: {
      kind: "mechanic",
      authorityId: "mechanic:literal.v1",
      authorityDigest: TOPOLOGY_DIGEST,
      protocolRef: "cell-execution-protocol.v1",
      providerSlotId: `slot:${cellId}`,
      configuration
    },
    outcome: {
      portId: `${cellId}:outcome`,
      contractId: options.outcomeContract ?? "semantic-value.v1",
      variants: options.variants ?? ["SUCCESS"]
    },
    sourcePointers: [`topology.authority.json#/${cellId}`],
    sourceAuthorityDigests: [TOPOLOGY_DIGEST]
  };
}

function topologyEdge(edgeId, kind, from, to, options = {}) {
  return {
    edgeId,
    kind,
    from: { cellId: from.cellId, portId: from.outcome.portId },
    to: { cellId: to.cellId, portId: to.input.portId },
    edgeContractId: to.input.contractId,
    authorityDigest: TOPOLOGY_DIGEST,
    sourcePointers: [`topology.authority.json#/edges/${edgeId}`],
    ...options
  };
}

function topologyGraph(scenarioCell) {
  const fanout = topologyCell(scenarioCell, "cell:mechanic:fanout", { op: "literal", value: { broadcast: true } }, { inputContract: "intent.v1" });
  const left = topologyCell(scenarioCell, "cell:mechanic:fan.a", { op: "literal", value: 1 });
  const right = topologyCell(scenarioCell, "cell:mechanic:fan.b", { op: "literal", value: 2 });
  const merge = topologyCell(scenarioCell, "cell:mechanic:merge", {
    op: "object",
    fields: { joinedA: { op: "path", from: "input", path: "a" }, joinedB: { op: "path", from: "input", path: "b" } }
  });
  const after = topologyCell(scenarioCell, "cell:mechanic:after", {
    op: "object",
    fields: {
      joinedA: { op: "path", from: "input", path: "joinedA" },
      joinedB: { op: "path", from: "input", path: "joinedB" }
    }
  });
  const recovered = topologyCell(scenarioCell, "cell:mechanic:recovered", {
    op: "object",
    fields: { recovered: { op: "literal", value: true }, projected: { op: "path", from: "input", path: "projected" } }
  });
  const cancelled = topologyCell(scenarioCell, "cell:mechanic:cancelled", {
    op: "object",
    fields: { cancelled: { op: "literal", value: true }, detail: { op: "path", from: "input", path: "code" } }
  });
  const audit = topologyCell(scenarioCell, "cell:mechanic:audit", {
    op: "object",
    fields: {
      symbol: { op: "path", from: "root", path: "symbol" },
      amounts: { op: "path", from: "root", path: "amounts" },
      joinedA: { op: "path", from: "input", path: "joinedA" },
      joinedB: { op: "path", from: "input", path: "joinedB" }
    }
  }, { outcomeContract: "intent.v1" });
  const cells = [fanout, left, right, merge, after, recovered, cancelled, audit];
  const broadcastA = topologyEdge("edge:broadcast:a", "broadcast", fanout, left, { groupId: "group:fan" });
  const broadcastB = topologyEdge("edge:broadcast:b", "broadcast", fanout, right, { groupId: "group:fan" });
  const joinA = topologyEdge("edge:join:a", "join", left, merge, { groupId: "group:merge", joinSlotId: "a" });
  const joinB = topologyEdge("edge:join:b", "join", right, merge, { groupId: "group:merge", joinSlotId: "b" });
  const mergeToAfter = topologyEdge("edge:sequence:merge-after", "sequence", merge, after);
  const afterToRecovered = topologyEdge("edge:failure:after", "failure", after, recovered, { bindingAuthorityId: "binding:recovery" });
  const afterToCancelled = topologyEdge("edge:cancellation:after", "cancellation", after, cancelled);
  const afterToAudit = topologyEdge("edge:sequence:after-audit", "sequence", after, audit);
  return {
    cells,
    edges: [broadcastA, broadcastB, joinA, joinB, mergeToAfter, afterToRecovered, afterToCancelled, afterToAudit],
    decompositions: [{
      parentCellId: scenarioCell.cellId,
      entryCellIds: [fanout.cellId],
      exitCellIds: [audit.cellId],
      returnBindingAuthorityId: "binding:return:resolve"
    }],
    edgeGroups: [
      { groupId: "group:fan", kind: "broadcast", edgeIds: [broadcastA.edgeId, broadcastB.edgeId], policy: "all" },
      {
        groupId: "group:merge",
        kind: "join",
        edgeIds: [joinA.edgeId, joinB.edgeId],
        policy: "all-required",
        joinCellId: merge.cellId,
        requiredSlotIds: ["a", "b"]
      }
    ]
  };
}

let cachedCsharpTopology;

async function csharpTopologyRepresentative() {
  if (cachedCsharpTopology) return cachedCsharpTopology;
  const { plan, registry, sources } = await csharpRepresentative();
  const { CsharpCapabilityExecutionEmitter } = await loadModule("consumer-projection/projection/csharp/capability-execution-emitter.js");
  const graph = structuredClone(plan.canonicalGraph);
  const scenarioCell = graph.cells.find((cell) => cell.altitude === "scenario");
  const topology = topologyGraph(scenarioCell);
  graph.cells = [scenarioCell, ...topology.cells];
  graph.edges = topology.edges;
  graph.decompositions = topology.decompositions;
  graph.edgeGroups = topology.edgeGroups;
  graph.recurrenceAuthorities = [];
  graph.requiredProviderSlots = topology.cells.map((cell) => ({
    slotId: cell.execution.providerSlotId,
    cellId: cell.cellId,
    mechanicId: "literal",
    profileConstraints: ["deterministic"]
  }));
  const craftedPlan = {
    ...plan,
    canonicalGraph: graph,
    bindingAuthorities: [{
      id: "binding:recovery",
      inputContract: { contractId: "semantic-value.v1" },
      outputContract: { contractId: "semantic-value.v1" },
      binding: {
        projectionId: "binding:recovery",
        platformCapabilityId: "sda-declarative-state-projection.v1",
        configuration: { output: { recovered: true, projected: true } }
      }
    }]
  };
  const files = new CsharpCapabilityExecutionEmitter().emit({
    repositoryRoot: REPO_ROOT,
    workspaceRoot: TEST_WORKSPACE,
    plan: craftedPlan,
    registry,
    fixtures: topologyFixtures(),
    interfaceAuthority: sources.interfaceAuthority,
    sourcePointers: ["consumer-workspace.authority.json"]
  });
  cachedCsharpTopology = { plan: craftedPlan, files };
  return cachedCsharpTopology;
}

test("the csharp carrier walker resolves broadcast, join and disposition topology", async (t) => {
  const { plan, files } = await csharpTopologyRepresentative();
  const bindings = JSON.parse(fileContent(files, "csharp/capability-bindings.json"));
  assert.equal(bindings.length, 1);
  assert.equal(bindings[0].id, "binding:recovery");
  const carrier = JSON.parse(fileContent(files, "csharp/capability-carrier.json"));
  const projection = carrier.eventExecutionProjections[0];
  const route = (fromCellId, toCellId) => {
    const found = projection.routes.find((item) => item.fromCellId === fromCellId && item.toCellId === toCellId);
    assert.ok(found, `${fromCellId} -> ${toCellId}`);
    return found;
  };
  assert.equal(route("cell:mechanic:fanout", "cell:mechanic:fan.a").groupId, "group:fan");
  assert.equal(route("cell:mechanic:fanout", "cell:mechanic:fan.a").edgeKind, "broadcast");
  assert.equal(route("cell:mechanic:fan.a", "cell:mechanic:merge").joinSlotId, "a");
  assert.equal(route("cell:mechanic:after", "cell:mechanic:recovered").bindingAuthorityId, "binding:recovery");
  assert.equal(route("cell:mechanic:after", "cell:mechanic:recovered").edgeKind, "failure");
  const patterns = JSON.parse(fileContent(files, "csharp/execution-patterns.json"));
  assert.ok(patterns.patterns.some((pattern) => pattern.patternType === "broadcast"));
  assert.ok(patterns.patterns.some((pattern) => pattern.patternType === "join" && pattern.join.joinCellId === "cell:mechanic:merge"));
  const csproj = fileContent(files, "csharp/ProjectedConsumerTest.generated.csproj");
  assert.ok(csproj.includes("capability-contracts.json"));
  assert.ok(csproj.includes("capability-bindings.json"));

  const projected = path.join(TEST_WORKSPACE, "topology-projected");
  for (const file of files) {
    const destination = path.join(projected, ...file.relativePath.split("/"));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, file.content, "utf8");
  }
  const run = spawnSync("dotnet", [
    "run", "--project", path.join(projected, "csharp", "ProjectedConsumerTest.generated.csproj")
  ], { cwd: REPO_ROOT, encoding: "utf8", timeout: 600_000 });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  const results = run.stdout.split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => { try { return JSON.parse(line); } catch { return null; } })
    .filter((value) => value && value.fixtureId);
  assert.equal(results.length, 5);
  const byFixture = Object.fromEntries(results.map((entry) => [entry.fixtureId, entry.result]));

  const happy = byFixture["topology-broadcast-join"];
  assert.equal(happy.disposition, "terminated");
  assert.equal(happy.outcomeVariant, "TERMINAL");
  assert.equal(happy.outcome.symbol, "QQQ");
  assert.deepEqual(happy.outcome.amounts, [21, 4]);
  assert.equal(happy.outcome.joinedA, 1);
  assert.equal(happy.outcome.joinedB, 2);
  assert.deepEqual(
    happy.graphExecution.cellTestimony.map((cell) => cell.cellId),
    ["cell:mechanic:fanout", "cell:mechanic:fan.a", "cell:mechanic:fan.b", "cell:mechanic:merge", "cell:mechanic:after", "cell:mechanic:audit"]
  );
  assert.equal(happy.graphExecution.cellTestimony.find((cell) => cell.cellId === "cell:mechanic:merge").disposition, "completed");
  assert.deepEqual(
    happy.graphExecution.edgeTestimony.map((edge) => edge.edgeId),
    [
      "route:cell:mechanic:fanout->cell:mechanic:fan.a",
      "route:cell:mechanic:fan.a->cell:mechanic:merge",
      "route:cell:mechanic:fanout->cell:mechanic:fan.b",
      "route:cell:mechanic:fan.b->cell:mechanic:merge",
      "route:cell:mechanic:merge->cell:mechanic:after"
    ]
  );

  const failure = byFixture["topology-failure-route"];
  assert.equal(failure.disposition, "terminated");
  assert.deepEqual(failure.outcome, { recovered: true, projected: true });
  assert.ok(failure.graphExecution.cellTestimony.some((cell) => cell.cellId === "cell:mechanic:recovered"));
  assert.ok(!failure.graphExecution.cellTestimony.some((cell) => cell.cellId === "cell:mechanic:audit"));
  assert.ok(failure.graphExecution.edgeTestimony.some((edge) =>
    edge.edgeId === "route:cell:mechanic:after->cell:mechanic:recovered" && edge.admissionDisposition === "admitted"));

  const cancelled = byFixture["topology-cancellation-route"];
  assert.equal(cancelled.disposition, "terminated");
  assert.deepEqual(cancelled.outcome, { cancelled: true, detail: "CANCELLED" });
  assert.ok(cancelled.graphExecution.edgeTestimony.some((edge) =>
    edge.edgeId === "route:cell:mechanic:after->cell:mechanic:cancelled" && edge.admissionDisposition === "admitted"));

  const inputRejected = byFixture["topology-input-rejected"];
  assert.equal(inputRejected.disposition, "rejected");
  assert.equal(inputRejected.outcomeVariant, "INPUT_REJECTED");
  assert.deepEqual(inputRejected.executions.map((execution) => execution.scenarioId), ["resolve"]);
  assert.deepEqual(inputRejected.graphExecution.cellTestimony, []);

  const outcomeRejected = byFixture["topology-outcome-rejected"];
  assert.equal(outcomeRejected.outcomeVariant, "OUTCOME_REJECTED");
  const rejectedOutcome = outcomeRejected.graphExecution.cellTestimony.find((cell) => cell.cellId === "cell:mechanic:audit");
  assert.equal(rejectedOutcome.disposition, "rejected");
  assert.equal(rejectedOutcome.outcomeVariant, "OUTCOME_REJECTED");

  const timedRecords = assertCompleteTiming(happy.graphExecution, "csharp topology");
  assertCompleteTiming(failure.graphExecution, "csharp failure route");
  assertCompleteTiming(cancelled.graphExecution, "csharp cancellation route");
  assert.equal(timingContractDigest(happy.graphExecution), TIMING_CONTRACT_DIGEST, "csharp timing contract");
  assert.ok(assertResolverTestimonyShape(happy.graphExecution, "csharp topology")
    .some((record) => record.patternType === "join"), "csharp topology join resolver testimony");
  recordResolverTestimonyShape("csharp", happy.graphExecution);
  t.diagnostic(`csharp projected timing: ${timedRecords} records, shape digest ${timingShapeDigest(happy.graphExecution)}`);
});

function csharpChainingPlan() {
  return { ...pythonChainingPlan(), target: "csharp" };
}

test("the csharp carrier walker chains scenarios and admits scenario boundaries", async () => {
  const { registry } = await csharpRepresentative();
  const { CsharpCapabilityExecutionEmitter } = await loadModule("consumer-projection/projection/csharp/capability-execution-emitter.js");
  const plan = csharpChainingPlan();
  const fixtures = pythonChainingFixtures();
  const files = new CsharpCapabilityExecutionEmitter().emit({
    repositoryRoot: REPO_ROOT,
    workspaceRoot: TEST_WORKSPACE,
    plan,
    registry,
    fixtures,
    interfaceAuthority: {
      interfaceAuthorityType: "consumer-interface-authority.v1",
      interfaces: [],
      portBindings: [],
      projectionBindings: []
    },
    sourcePointers: ["consumer-workspace.authority.json"]
  });

  const operations = JSON.parse(fileContent(files, "csharp/execution-operations.json"));
  assert.equal(operations.rootScenarioId, "first");
  const secondScenario = operations.scenarios.find((scenario) => scenario.scenarioId === "second");
  assert.equal(secondScenario.inputContractId, "request.v1");
  assert.equal(secondScenario.outcomeContractId, "result.v1");

  const carrier = JSON.parse(fileContent(files, "csharp/capability-carrier.json"));
  assert.equal(carrier.scenarioCells.length, 2);
  const transition = carrier.scenarioCells
    .find((cell) => cell.scenarioId === "first").routes
    .find((route) => route.targetScenarioId === "second");
  assert.ok(transition, "scenario transition route");
  assert.equal(transition.fromCellId, "cell:scenario:first");
  assert.equal(transition.toCellId, "cell:scenario:second");
  assert.equal(transition.semanticProgress, "narrowing");

  const body = fileContent(files, "csharp/Program.generated.cs");
  assert.ok(body.includes("outcomeDigest"));
  assert.ok(body.includes("\"route:\""));

  const projected = path.join(TEST_WORKSPACE, "csharp-chaining-projected");
  writeProjection(projected, files, fixtures);
  const run = spawnSync("dotnet", [
    "run", "--project", path.join(projected, "csharp", "ProjectedConsumerTest.generated.csproj")
  ], { cwd: REPO_ROOT, encoding: "utf8", timeout: 600_000 });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  const results = run.stdout.split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => { try { return JSON.parse(line); } catch { return null; } })
    .filter((value) => value && value.fixtureId);
  const byFixture = Object.fromEntries(results.map((entry) => [entry.fixtureId, entry.result]));

  const chained = byFixture["chaining-terminal"];
  assert.equal(chained.disposition, "terminated");
  assert.deepEqual(chained.executions.map((execution) => execution.scenarioId), ["first", "second"]);
  assert.deepEqual(chained.outcome, { ticket: "T-1", accepted: true });
  assert.equal(chained.outcomeVariant, "TERMINAL");
  const edgeIds = chained.graphExecution.edgeTestimony.map((edge) => edge.edgeId);
  assert.ok(edgeIds.includes("route:cell:scenario:first->cell:scenario:second"), JSON.stringify(edgeIds));
  for (const cellId of ["cell:mechanic:first.child", "cell:mechanic:second.child"]) {
    const cell = chained.graphExecution.cellTestimony.find((entry) => entry.cellId === cellId);
    assert.ok(cell, cellId);
    assert.equal(cell.providerProfileId, "sda-semantic-value-graph-provider.v1");
    assert.equal(cell.outcomeDigest, canonicalDigest(chained.outcome));
  }

  const inputRejected = byFixture["chaining-input-rejected"];
  assert.equal(inputRejected.disposition, "rejected");
  assert.equal(inputRejected.outcomeVariant, "INPUT_REJECTED");
  assert.deepEqual(inputRejected.executions.map((execution) => execution.scenarioId), ["first"]);
  assert.deepEqual(inputRejected.graphExecution.cellTestimony, []);

  const outcomeRejected = byFixture["chaining-outcome-rejected"];
  assert.equal(outcomeRejected.disposition, "rejected");
  assert.equal(outcomeRejected.outcomeVariant, "OUTCOME_REJECTED");
  assert.deepEqual(outcomeRejected.executions.map((execution) => execution.scenarioId), ["first", "second"]);
  assert.ok(outcomeRejected.graphExecution.cellTestimony.some((cell) =>
    cell.cellId === "cell:mechanic:second.child" && cell.disposition === "completed"));

  const canonicalCellIds = plan.canonicalGraph.cells.map((cell) => cell.cellId);
  recordCrossTargetEvidence("csharp", "chaining-terminal", chained, canonicalCellIds);
  recordCrossTargetEvidence("csharp", "chaining-input-rejected", inputRejected, canonicalCellIds);
  recordCrossTargetEvidence("csharp", "chaining-outcome-rejected", outcomeRejected, canonicalCellIds);
});

let cachedNodeTopology;

async function nodeTopologyRepresentative() {
  if (cachedNodeTopology) return cachedNodeTopology;
  const { plan, registry } = await representative();
  const { CapabilityExecutionEmitter } = await loadModule("consumer-projection/projection/node/capability-execution-emitter.js");
  const graph = structuredClone(plan.canonicalGraph);
  const scenarioCell = graph.cells.find((cell) => cell.altitude === "scenario");
  const topology = topologyGraph(scenarioCell);
  graph.cells = [scenarioCell, ...topology.cells];
  graph.edges = topology.edges;
  graph.decompositions = topology.decompositions;
  graph.edgeGroups = topology.edgeGroups;
  graph.recurrenceAuthorities = [];
  graph.requiredProviderSlots = topology.cells.map((cell) => ({
    slotId: cell.execution.providerSlotId,
    cellId: cell.cellId,
    mechanicId: "literal",
    profileConstraints: ["deterministic"]
  }));
  const craftedPlan = {
    ...plan,
    canonicalGraph: graph,
    bindingAuthorities: [{
      id: "binding:recovery",
      inputContract: { contractId: "semantic-value.v1" },
      outputContract: { contractId: "semantic-value.v1" },
      binding: {
        projectionId: "binding:recovery",
        platformCapabilityId: "sda-declarative-state-projection.v1",
        configuration: { output: { recovered: true, projected: true } }
      }
    }]
  };
  const files = new CapabilityExecutionEmitter().emit({
    repositoryRoot: REPO_ROOT,
    workspaceRoot: TEST_WORKSPACE,
    plan: craftedPlan,
    registry,
    fixtures: topologyFixtures(),
    interfaceAuthority: {
      interfaceAuthorityType: "consumer-interface-authority.v1",
      contractValidatorCapabilityId: "sda-schema-contract-admission.v1",
      interfaces: [],
      portBindings: [],
      projectionBindings: []
    },
    sourcePointers: ["consumer-workspace.authority.json"]
  });
  cachedNodeTopology = { plan: craftedPlan, files };
  return cachedNodeTopology;
}

test("the node carrier walker resolves broadcast, join and disposition topology", async (t) => {
  const { files } = await nodeTopologyRepresentative();
  const carrier = JSON.parse(fileContent(files, "node/capability-carrier.json"));
  const projection = carrier.eventExecutionProjections[0];
  const route = (fromCellId, toCellId) => {
    const found = projection.routes.find((item) => item.fromCellId === fromCellId && item.toCellId === toCellId);
    assert.ok(found, `${fromCellId} -> ${toCellId}`);
    return found;
  };
  assert.equal(route("cell:mechanic:fanout", "cell:mechanic:fan.a").edgeKind, "broadcast");
  assert.equal(route("cell:mechanic:fanout", "cell:mechanic:fan.a").groupId, "group:fan");
  assert.equal(route("cell:mechanic:fan.a", "cell:mechanic:merge").edgeKind, "join");
  assert.equal(route("cell:mechanic:fan.a", "cell:mechanic:merge").groupId, "group:merge");
  assert.equal(route("cell:mechanic:fan.a", "cell:mechanic:merge").joinSlotId, "a");
  assert.equal(route("cell:mechanic:after", "cell:mechanic:recovered").edgeKind, "failure");
  assert.equal(route("cell:mechanic:after", "cell:mechanic:recovered").bindingAuthorityId, "binding:recovery");
  const contracts = JSON.parse(fileContent(files, "node/capability-contracts.json"));
  assert.equal(contracts.authorityType, "consumer-contract-authorities.v1");
  assert.ok(contracts.contracts["intent.v1"] && contracts.contracts["resolved.v1"]);
  const bindings = JSON.parse(fileContent(files, "node/capability-bindings.json"));
  assert.equal(bindings.length, 1);
  assert.equal(bindings[0].id, "binding:recovery");
  const body = fileContent(files, "node/capability-execution.generated.mjs");
  assert.ok(body.includes("capability-contracts.json"));
  assert.ok(body.includes("capability-bindings.json"));
  assert.ok(body.includes("INPUT_REJECTED"));
  assert.ok(body.includes("OUTCOME_REJECTED"));

  const projected = path.join(TEST_WORKSPACE, "node-topology-projected");
  for (const file of files) {
    const destination = path.join(projected, ...file.relativePath.split("/"));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, file.content, "utf8");
  }
  fs.mkdirSync(path.join(projected, "fixtures"), { recursive: true });
  fs.writeFileSync(path.join(projected, "fixtures", "fixtures.json"), JSON.stringify(topologyFixtures(), null, 2), "utf8");
  const runtime = await import(pathToFileURL(path.join(projected, "node", "capability-runtime.generated.mjs")).href);

  const happy = await runtime.runFixture("topology-broadcast-join");
  assert.equal(happy.disposition, "terminated", JSON.stringify(happy.graphExecution && happy.graphExecution.outcome));
  assert.equal(happy.graphExecution.outcomeVariant, "TERMINAL");
  assert.equal(happy.outcome.symbol, "QQQ");
  assert.deepEqual(happy.outcome.amounts, [21, 4]);
  assert.equal(happy.outcome.joinedA, 1);
  assert.equal(happy.outcome.joinedB, 2);
  const happyResolvers = happy.graphExecution.resolverTestimony.map((item) => item.patternType);
  assert.ok(happyResolvers.includes("broadcast"), JSON.stringify(happyResolvers));
  assert.ok(happyResolvers.includes("join"), JSON.stringify(happyResolvers));
  const happyCells = happy.graphExecution.cellTestimony.map((cell) => cell.cellId);
  for (const expected of [
    "cell:mechanic:fanout", "cell:mechanic:fan.a", "cell:mechanic:fan.b",
    "cell:mechanic:merge", "cell:mechanic:after", "cell:mechanic:audit"
  ]) assert.ok(happyCells.includes(expected), expected);
  const happyEdges = happy.graphExecution.edgeTestimony.map((edge) => edge.edgeId);
  for (const expected of [
    "route:cell:mechanic:fanout->cell:mechanic:fan.a",
    "route:cell:mechanic:fan.a->cell:mechanic:merge",
    "route:cell:mechanic:fanout->cell:mechanic:fan.b",
    "route:cell:mechanic:fan.b->cell:mechanic:merge",
    "route:cell:mechanic:merge->cell:mechanic:after",
    "route:cell:mechanic:after->cell:mechanic:audit"
  ]) assert.ok(happyEdges.includes(expected), expected);
  assert.equal(runtime.conformance(happy).admissionDisposition, "ADMITTED");

  const failure = await runtime.runFixture("topology-failure-route");
  assert.equal(failure.disposition, "terminated");
  assert.deepEqual(failure.outcome, { recovered: true, projected: true });
  assert.ok(failure.graphExecution.resolverTestimony.some((item) => item.patternType === "failure"));
  assert.ok(failure.graphExecution.cellTestimony.some((cell) => cell.cellId === "cell:mechanic:recovered"));
  assert.ok(!failure.graphExecution.cellTestimony.some((cell) => cell.cellId === "cell:mechanic:audit"));
  const failureEdge = failure.graphExecution.edgeTestimony.find((edge) =>
    edge.edgeId === "route:cell:mechanic:after->cell:mechanic:recovered");
  assert.equal(failureEdge.bindingAuthorityId, "binding:recovery");
  assert.equal(failureEdge.admissionDisposition, "admitted");

  const cancelled = await runtime.runFixture("topology-cancellation-route");
  assert.equal(cancelled.disposition, "terminated");
  assert.deepEqual(cancelled.outcome, { cancelled: true, detail: "CANCELLED" });
  assert.ok(cancelled.graphExecution.resolverTestimony.some((item) => item.patternType === "cancellation"));

  const inputRejected = await runtime.runFixture("topology-input-rejected");
  assert.equal(inputRejected.outcomeVariant, "INPUT_REJECTED");
  assert.equal(inputRejected.disposition, "rejected");
  assert.deepEqual(inputRejected.executions.map((item) => item.scenarioId), ["resolve"]);
  assert.deepEqual(inputRejected.graphExecution.cellTestimony, []);

  const outcomeRejected = await runtime.runFixture("topology-outcome-rejected");
  assert.equal(outcomeRejected.outcomeVariant, "OUTCOME_REJECTED");
  const rejectedOutcome = outcomeRejected.graphExecution.cellTestimony.find((cell) => cell.cellId === "cell:mechanic:audit");
  assert.equal(rejectedOutcome.disposition, "rejected");
  assert.equal(rejectedOutcome.outcomeVariant, "OUTCOME_REJECTED");

  const timedRecords = assertCompleteTiming(happy.graphExecution, "node topology");
  assertCompleteTiming(failure.graphExecution, "node failure route");
  assertCompleteTiming(cancelled.graphExecution, "node cancellation route");
  assert.equal(timingContractDigest(happy.graphExecution), TIMING_CONTRACT_DIGEST, "node timing contract");
  assert.ok(assertResolverTestimonyShape(happy.graphExecution, "node topology")
    .some((record) => record.patternType === "broadcast"), "node topology broadcast resolver testimony");
  assert.ok(assertResolverTestimonyShape(failure.graphExecution, "node failure route")
    .some((record) => record.patternType === "failure"), "node failure resolver testimony");
  assert.ok(assertResolverTestimonyShape(cancelled.graphExecution, "node cancellation route")
    .some((record) => record.patternType === "cancellation"), "node cancellation resolver testimony");
  recordResolverTestimonyShape("node", happy.graphExecution);
  t.diagnostic(`node projected timing: ${timedRecords} records, shape digest ${timingShapeDigest(happy.graphExecution)}`);
});

function nodeChainingPlan() {
  const D = `sha256:${"e".repeat(64)}`;
  const first = pythonRoutingCell("cell:scenario:first", {
    altitude: "scenario", slot: false, inputContract: "request.v1", outcomeContract: "request.v1", variants: ["TERMINAL"]
  });
  const second = pythonRoutingCell("cell:scenario:second", {
    altitude: "scenario", slot: false, inputContract: "request.v1", outcomeContract: "result.v1", variants: ["TERMINAL"]
  });
  const firstChild = pythonRoutingCell("cell:mechanic:first.child", {
    parentCellId: first.cellId, configuration: { op: "path", from: "input", path: "" }
  });
  const secondChild = pythonRoutingCell("cell:mechanic:second.child", {
    parentCellId: second.cellId, configuration: { op: "path", from: "input", path: "" }
  });
  const transition = pythonRoutingEdge("edge:transition:first-second", "sequence", first, second, { edgeContractId: "request.v1" });
  const cells = [first, second, firstChild, secondChild];
  return {
    executionEmbodimentPlanType: "consumer-execution-embodiment-plan.v3",
    target: "node",
    capabilityId: "chaining-capability",
    canonicalGraph: {
      graphType: "sda-semantic-execution-graph.v1",
      graphId: "graph:chaining",
      graphVersion: "1.0.0",
      rootCellId: first.cellId,
      authority: { capabilityId: "chaining-capability", authorityDigest: D, sourceRefs: ["fixture.json"] },
      cells,
      edges: [transition],
      decompositions: [
        { parentCellId: first.cellId, entryCellIds: [firstChild.cellId], exitCellIds: [firstChild.cellId], returnBindingAuthorityId: "binding:return:first" },
        { parentCellId: second.cellId, entryCellIds: [secondChild.cellId], exitCellIds: [secondChild.cellId], returnBindingAuthorityId: "binding:return:second" }
      ],
      edgeGroups: [],
      recurrenceAuthorities: [],
      requiredProviderSlots: [firstChild, secondChild].map((item) => ({
        slotId: item.execution.providerSlotId, cellId: item.cellId, mechanicId: "path", profileConstraints: ["deterministic"]
      }))
    },
    canonicalGraphDigest: D,
    realizationOverlay: {
      overlayType: "execution-graph-realization-overlay.v1",
      overlayId: "overlay:chaining",
      graphId: "graph:chaining",
      canonicalGraphDigest: D,
      targetId: "node",
      providerBindings: [],
      physicalCells: [],
      physicalEdges: []
    },
    realizedGraphDigest: D,
    sourceMap: Object.fromEntries(cells.map((item) => [item.cellId, ["fixture.json"]])),
    contractCatalog: {
      authorityType: "consumer-contract-authorities.v1",
      contracts: {
        "request.v1": schema("request.v1", {
          type: "object", required: ["ticket"], properties: { ticket: { type: "string" }, accepted: {} }
        }),
        "result.v1": schema("result.v1", {
          type: "object", required: ["accepted"], properties: { accepted: { type: "boolean" }, ticket: { type: "string" } }
        })
      }
    },
    bindingAuthorities: []
  };
}

test("the node carrier walker chains scenarios and admits scenario boundaries", async () => {
  const { registry } = await representative();
  const { CapabilityExecutionEmitter } = await loadModule("consumer-projection/projection/node/capability-execution-emitter.js");
  const plan = nodeChainingPlan();
  const fixtures = pythonChainingFixtures();
  const files = new CapabilityExecutionEmitter().emit({
    repositoryRoot: REPO_ROOT,
    workspaceRoot: TEST_WORKSPACE,
    plan,
    registry,
    fixtures,
    interfaceAuthority: {
      interfaceAuthorityType: "consumer-interface-authority.v1",
      interfaces: [],
      portBindings: [],
      projectionBindings: []
    },
    sourcePointers: ["consumer-workspace.authority.json"]
  });

  const operations = JSON.parse(fileContent(files, "node/execution-operations.json"));
  assert.equal(operations.rootScenarioId, "first");
  const secondScenario = operations.scenarios.find((scenario) => scenario.scenarioId === "second");
  assert.equal(secondScenario.inputContractId, "request.v1");
  assert.equal(secondScenario.outcomeContractId, "result.v1");

  const carrier = JSON.parse(fileContent(files, "node/capability-carrier.json"));
  const transition = carrier.scenarioCells
    .find((cell) => cell.scenarioId === "first").routes
    .find((route) => route.targetScenarioId === "second");
  assert.ok(transition, "scenario transition route");
  assert.equal(transition.fromCellId, "cell:scenario:first");
  assert.equal(transition.toCellId, "cell:scenario:second");
  assert.equal(transition.semanticProgress, "narrowing");

  const projected = path.join(TEST_WORKSPACE, "node-chaining-projected");
  writeProjection(projected, files, fixtures);
  const runtime = await import(pathToFileURL(path.join(projected, "node", "capability-runtime.generated.mjs")).href);

  const chained = await runtime.runFixture("chaining-terminal");
  assert.equal(chained.disposition, "terminated", JSON.stringify(chained.graphExecution && chained.graphExecution.outcome));
  assert.deepEqual(chained.executions.map((execution) => execution.scenarioId), ["first", "second"]);
  assert.deepEqual(chained.outcome, { ticket: "T-1", accepted: true });
  assert.equal(chained.graphExecution.outcomeVariant, "TERMINAL");
  const edgeIds = chained.graphExecution.edgeTestimony.map((edge) => edge.edgeId);
  assert.ok(edgeIds.includes("route:cell:scenario:first->cell:scenario:second"), JSON.stringify(edgeIds));
  for (const cellId of ["cell:mechanic:first.child", "cell:mechanic:second.child"]) {
    const cell = chained.graphExecution.cellTestimony.find((entry) => entry.cellId === cellId);
    assert.ok(cell, cellId);
    assert.equal(cell.providerProfileId, "sda-semantic-value-graph-provider.v1");
    assert.equal(cell.outcomeDigest, canonicalDigest(chained.outcome));
  }
  const conformance = runtime.conformance(chained);
  assert.equal(conformance.admissionDisposition, "ADMITTED", JSON.stringify(conformance.findings));

  const inputRejected = await runtime.runFixture("chaining-input-rejected");
  assert.equal(inputRejected.disposition, "rejected");
  assert.equal(inputRejected.outcomeVariant, "INPUT_REJECTED");
  assert.deepEqual(inputRejected.executions.map((execution) => execution.scenarioId), ["first"]);
  assert.deepEqual(inputRejected.graphExecution.cellTestimony, []);

  const outcomeRejected = await runtime.runFixture("chaining-outcome-rejected");
  assert.equal(outcomeRejected.disposition, "rejected");
  assert.equal(outcomeRejected.outcomeVariant, "OUTCOME_REJECTED");
  assert.deepEqual(outcomeRejected.executions.map((execution) => execution.scenarioId), ["first", "second"]);
  assert.ok(outcomeRejected.graphExecution.cellTestimony.some((cell) =>
    cell.cellId === "cell:mechanic:second.child" && cell.disposition === "completed"));

  const canonicalCellIds = plan.canonicalGraph.cells.map((cell) => cell.cellId);
  recordCrossTargetEvidence("node", "chaining-terminal", chained, canonicalCellIds);
  recordCrossTargetEvidence("node", "chaining-input-rejected", inputRejected, canonicalCellIds);
  recordCrossTargetEvidence("node", "chaining-outcome-rejected", outcomeRejected, canonicalCellIds);
});

test("the csharp estate plan builds and executes the emitted body end-to-end", {
  skip: process.env.SFX_EMBODY_ROOT ? false : "SFX_EMBODY_ROOT is not set"
}, async () => {
  const estateRoot = path.join(process.env.SFX_EMBODY_ROOT, "embodiments", "resolve-equity-market-price-evidence");
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "sda-csharp-estate-"));
  fs.cpSync(estateRoot, workspace, {
    recursive: true,
    filter(candidate) {
      const relative = path.relative(estateRoot, candidate);
      const top = relative.split(path.sep)[0];
      if (!relative) return true;
      return top !== "projected" && top !== ".git" && !top.startsWith(".projected.");
    }
  });
  process.once("exit", () => {
    try { fs.rmSync(workspace, { recursive: true, force: true }); } catch { /* cleanup only */ }
  });
  const { projectConsumerCapability } = await loadModule("interfaces/consumer-projection/project.js");
  const projection = await projectConsumerCapability(workspace, {
    repositoryRoot: REPO_ROOT,
    projectionTargets: ["csharp"],
    fullMechanics: true
  });
  const csharpFiles = projection.plan.files.filter((file) => file.target === "csharp");
  assert.equal(JSON.stringify(csharpFiles).includes("graph-v1-compatibility-provider"), false);
  for (const file of csharpFiles) {
    assert.match(file.digest, /^sha256:[0-9a-f]{64}$/, file.relativePath);
    assert.ok(file.sourcePointers.length > 0, file.relativePath);
  }
  const csharpDir = path.join(projection.outDir, "csharp");
  assert.ok(fs.existsSync(path.join(csharpDir, "Program.generated.cs")));
  assert.ok(fs.existsSync(path.join(csharpDir, "CapabilityOperations.generated.cs")));
  const carrier = JSON.parse(fs.readFileSync(path.join(csharpDir, "capability-carrier.json"), "utf8"));
  assert.equal(carrier.carrierType, "fractal-execution-carrier.v1");
  assert.equal(carrier.capabilityId, "resolve-equity-market-price-evidence");
  assert.equal(carrier.eventExecutionProjections[0].projectionId, "projection:resolve-equity-market-price-evidence");
  const patterns = JSON.parse(fs.readFileSync(path.join(csharpDir, "execution-patterns.json"), "utf8"));
  assert.equal(patterns.catalogType, "execution-pattern-catalog.v1");
  assert.ok(patterns.patterns.some((pattern) => pattern.patternType === "sequence"));
  assert.ok(patterns.patterns.some((pattern) => pattern.patternType === "selection"));
  assert.ok(patterns.patterns.some((pattern) => pattern.patternType === "recurrence"));
  const operations = JSON.parse(fs.readFileSync(path.join(csharpDir, "execution-operations.json"), "utf8"));
  assert.equal(operations.operationCatalogType, "execution-operation-catalog.v1");
  assert.equal(operations.capabilityId, "resolve-equity-market-price-evidence");
  assert.ok(operations.operations.some((operation) => operation.expression !== null));
  assert.ok(operations.operations.some((operation) => String(operation.providerModule).includes("Graph/")));
  const body = fs.readFileSync(path.join(csharpDir, "Program.generated.cs"), "utf8");
  for (const referenced of ["capability-carrier.json", "execution-patterns.json", "execution-operations.json"]) {
    assert.ok(body.includes(referenced), referenced);
  }
  assert.ok(body.includes("ExecutionPatternResolvers.Execute"));
  assert.equal(body.includes("SemanticExecutionGraphScheduler"), false);
  const manifest = JSON.parse(fs.readFileSync(path.join(projection.outDir, "projection-manifest.json"), "utf8"));
  for (const relativePath of [
    "csharp/Program.generated.cs",
    "csharp/CapabilityOperations.generated.cs",
    "csharp/ProjectedConsumerCli.generated.cs",
    "csharp/Capability.projected.test.generated.cs",
    "csharp/capability-carrier.json",
    "csharp/execution-patterns.json",
    "csharp/execution-operations.json",
    "csharp/capability-fixtures.json"
  ]) {
    const entry = manifest.files.find((file) => file.path === relativePath);
    assert.ok(entry, relativePath);
    assert.match(entry.digest, /^sha256:[0-9a-f]{64}$/, relativePath);
    assert.ok(entry.sourcePointers.length > 0, relativePath);
    const content = csharpFiles.find((file) => file.relativePath === relativePath).content;
    assert.equal(entry.digest, csharpFiles.find((file) => file.relativePath === relativePath).digest, relativePath);
    assert.equal(content.includes("graph-v1-compatibility-provider"), false, relativePath);
  }
  const planSidecar = JSON.parse(fs.readFileSync(path.join(
    projection.outDir, "execution-plans", "consumer-execution-plan.csharp.v3.json"
  ), "utf8"));
  assert.equal(JSON.stringify(planSidecar).includes("graph-v1-compatibility-provider"), false);
  const testRun = spawnSync("dotnet", [
    "run", "--project", path.join(csharpDir, "ProjectedConsumerTest.generated.csproj")
  ], { cwd: REPO_ROOT, encoding: "utf8", timeout: 600_000 });
  assert.equal(testRun.status, 0, `${testRun.stdout}\n${testRun.stderr}`);
  const cliRun = spawnSync("dotnet", [
    "run", "--project", path.join(csharpDir, "ProjectedConsumerCli.generated.csproj"),
    "--", "--fixture=equity-qqq-evidence-resolves"
  ], { cwd: REPO_ROOT, encoding: "utf8", timeout: 600_000 });
  assert.equal(cliRun.status, 0, `${cliRun.stdout}\n${cliRun.stderr}`);
  const lines = cliRun.stdout.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const execution = JSON.parse(lines[lines.length - 1]);
  assert.equal(execution.disposition, "terminated");
  assert.equal(execution.outcomeVariant, "EQUITY_MARKET_PRICE_EVIDENCE_RESOLVED");
  assertLiveResolution(execution);
});

function pythonExecutable() {
  const candidates = [
    path.join(REPO_ROOT, "languages", "python", ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python"),
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Microsoft", "WindowsApps", "python.exe") : null
  ].filter(Boolean);
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ["--version"], { encoding: "utf8", timeout: 30000 });
    if (probe.status === 0) return candidate;
  }
  return null;
}

function pythonEnvironment() {
  return {
    ...process.env,
    PYTHONPATH: [path.join(REPO_ROOT, "languages", "python", "src"), process.env.PYTHONPATH].filter(Boolean).join(path.delimiter)
  };
}

let cachedPython;

async function representativePython() {
  if (cachedPython) return cachedPython;
  const { ConsumerExecutionEmbodimentCompiler } = await loadModule("consumer-projection/application/consumer-execution-embodiment-compiler.js");
  const { MechanicRegistry } = await loadModule("consumer-projection/projection/mechanic-registry.js");
  const { PythonCapabilityExecutionEmitter } = await loadModule("consumer-projection/projection/python/capability-execution-emitter.js");
  const registry = MechanicRegistry.load(REPO_ROOT, "python");
  const sources = representativeSources();
  const query = {
    capabilityId: sources.capability.capabilityId,
    authorityGraph: { ...sources, rootScenarioId: sources.capability.rootScenarioId },
    mechanicResolution: { projectionTarget: "python", resolutions: [] }
  };
  const capabilityAuthority = { capabilityId: sources.capability.capabilityId, authorityType: "representative-capability-authority.v1" };
  const plan = new ConsumerExecutionEmbodimentCompiler().compileV3(query, "python", capabilityAuthority, undefined, { registry });
  const files = new PythonCapabilityExecutionEmitter().emit({
    repositoryRoot: REPO_ROOT,
    workspaceRoot: TEST_WORKSPACE,
    plan,
    registry,
    fixtures: representativeFixtures(),
    interfaceAuthority: sources.interfaceAuthority,
    sourcePointers: ["consumer-workspace.authority.json"]
  });
  cachedPython = { plan, files, registry };
  return cachedPython;
}

test("the python emitted body realizes every slot without a compatibility provider", async () => {
  const { plan, files, registry } = await representativePython();
  assert.ok(plan.realizationOverlay.providerBindings.length > 0);
  assert.throws(
    () => registry.resolve("sda-unresolved-mechanic.v1"),
    /CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: 'sda-unresolved-mechanic\.v1'/
  );
  assert.equal(JSON.stringify(plan).includes("graph-v1-compatibility-provider"), false);
  for (const binding of plan.realizationOverlay.providerBindings) {
    const cell = plan.canonicalGraph.cells.find((candidate) => candidate.cellId === binding.cellId);
    const resolution = registry.resolve(binding.mechanicId, cell && cell.execution.configuration);
    const moduleRelative = resolution.profileModule || resolution.portModule;
    assert.ok(moduleRelative.length > 0, binding.mechanicId);
    assert.ok(fs.existsSync(path.join(REPO_ROOT, moduleRelative)), moduleRelative);
  }
  assert.ok(files.some((file) => file.relativePath === "python/consumer-execution.generated.py"));
  assert.ok(files.some((file) => file.relativePath === "python/consumer.generated.py"));
  const carrierFile = files.find((file) => file.relativePath === "python/capability-carrier.json");
  const patternFile = files.find((file) => file.relativePath === "python/execution-patterns.json");
  const operationFile = files.find((file) => file.relativePath === "python/execution-operations.json");
  const operationsModule = files.find((file) => file.relativePath === "python/capability-operations.generated.py");
  assert.ok(carrierFile, "carrier sidecar");
  assert.ok(patternFile, "pattern sidecar");
  assert.ok(operationFile, "operation sidecar");
  assert.ok(operationsModule, "compiled operations module");
  const carrier = JSON.parse(carrierFile.content);
  assert.equal(carrier.carrierType, "fractal-execution-carrier.v1");
  const patterns = JSON.parse(patternFile.content);
  assert.equal(patterns.catalogType, "execution-pattern-catalog.v1");
  const operations = JSON.parse(operationFile.content);
  assert.equal(operations.operationsType, "execution-operations.v1");
  assert.ok(operations.operations.length > 0);
  for (const descriptor of operations.operations) {
    if (descriptor.kind === "provider") assert.ok(descriptor.providerModule && descriptor.providerExport, descriptor.operationId);
    if (descriptor.kind === "expression") {
      assert.ok(descriptor.expression, descriptor.operationId);
      assert.match(descriptor.function, /^op_\d+$/);
    }
  }
  assert.ok(operationsModule.content.includes("execution-operations.json"));
  assert.match(operationsModule.content, /^def op_\d+\(scope\):$/m);
  for (const file of files) {
    assert.match(file.digest, /^sha256:[0-9a-f]{64}$/, file.relativePath);
    assert.ok(file.sourcePointers.length > 0, file.relativePath);
    assert.equal(file.digest, `sha256:${crypto.createHash("sha256").update(file.content).digest("hex")}`, file.relativePath);
  }
  const body = files.find((file) => file.relativePath === "python/consumer-execution.generated.py").content;
  assert.equal(body.includes("graph-v1-compatibility-provider"), false);
  assert.ok(body.includes("capability-carrier.json"));
  assert.ok(body.includes("execution-patterns.json"));
  assert.ok(body.includes("capability-operations.generated.py"));
  assert.ok(body.includes("scenario_kernel.platform.execution_pattern_resolvers"));
  for (const line of body.split("\n").filter((candidate) => candidate.startsWith("from "))) {
    assert.equal(line.includes("semantic_transformation_evaluator"), false, line);
    assert.equal(line.includes("semantic_execution_graph_mechanic_provider"), false, line);
  }
});

test("the python emitted seam runs the representative fixtures offline", async (t) => {
  const executable = pythonExecutable();
  if (!executable) return t.skip("required Python toolchain is not available");
  const { files } = await representativePython();
  const projected = path.join(TEST_WORKSPACE, "projected");
  for (const file of files) {
    const destination = path.join(projected, ...file.relativePath.split("/"));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, file.content, "utf8");
  }
  fs.mkdirSync(path.join(projected, "fixtures"), { recursive: true });
  fs.writeFileSync(path.join(projected, "fixtures", "fixtures.json"), JSON.stringify(representativeFixtures(), null, 2), "utf8");
  const seam = path.join(projected, "python", "consumer.generated.py");
  const run = (fixtureId) => spawnSync(executable, [seam, `--fixture=${fixtureId}`], {
    cwd: path.dirname(seam),
    encoding: "utf8",
    env: pythonEnvironment(),
    timeout: 120000
  });
  const execution = run("representative-compiled-body");
  assert.equal(execution.status, 0, execution.stderr || execution.stdout);
  const result = JSON.parse(execution.stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(result.disposition, "terminated", JSON.stringify(result.graphExecution && result.graphExecution.outcome));
  assert.equal(result.graphExecution.outcomeVariant, "TERMINAL");
  assert.equal(result.outcome.symbol, "qqq");
  assert.deepEqual(result.outcome.positives, [21, 4]);
  assert.equal(result.outcome.count, 3);
  assert.equal(result.outcome.message, "evidence:qqq");
  assert.equal(result.outcome.fingerprint, crypto.createHash("sha256").update(JSON.stringify("qqq")).digest("hex"));
  const graphOutcome = run("representative-graph-outcome");
  assert.equal(graphOutcome.status, 0, graphOutcome.stderr || graphOutcome.stdout);
  const graphResult = JSON.parse(graphOutcome.stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(graphResult.disposition, "terminated");
  assert.equal(graphResult.graphExecution.outcomeVariant, "EQUITY_RESOLVED");
  assert.equal(graphResult.outcome.evidence, "graph-outcome");
});

let cachedPythonCodegen;

async function representativeCodegenPython() {
  if (cachedPythonCodegen) return cachedPythonCodegen;
  const { plan, registry } = await representativePython();
  const { PythonCapabilityExecutionEmitter } = await loadModule("consumer-projection/projection/python/capability-execution-emitter.js");
  const files = new PythonCapabilityExecutionEmitter().emit({
    repositoryRoot: REPO_ROOT,
    workspaceRoot: TEST_WORKSPACE,
    plan,
    registry,
    fixtures: representativeFixtures(),
    interfaceAuthority: representativeSources().interfaceAuthority,
    sourcePointers: ["consumer-workspace.authority.json"],
    codegenPatterns: ["sequence", "selection"]
  });
  cachedPythonCodegen = { plan, files, registry };
  return cachedPythonCodegen;
}

test("a python codegen projection runs to the execute-mode outcome", async (t) => {
  const executable = pythonExecutable();
  if (!executable) return t.skip("required Python toolchain is not available");
  const execute = await representativePython();
  const codegen = await representativeCodegenPython();
  const patterns = JSON.parse(fileContent(codegen.files, "python/execution-patterns.json"));
  const codegenPatterns = patterns.patterns.filter((pattern) => pattern.mode === "codegen");
  assert.ok(codegenPatterns.some((pattern) => pattern.patternType === "sequence"));
  assert.ok(codegenPatterns.every((pattern) => pattern.patternType === "sequence" || pattern.patternType === "selection"));
  const body = fileContent(codegen.files, "python/consumer-execution.generated.py");
  assert.ok(body.includes("CODEGEN_PATTERNS"));
  assert.equal(body.includes("import execute_sequence as"), false);
  const executeDir = path.join(TEST_WORKSPACE, "codegen-parity-execute-python");
  const codegenDir = path.join(TEST_WORKSPACE, "codegen-parity-python");
  writeProjection(executeDir, execute.files, representativeFixtures());
  writeProjection(codegenDir, codegen.files, representativeFixtures());
  const run = (directory, fixtureId) => spawnSync(executable, [
    path.join(directory, "python", "consumer.generated.py"), `--fixture=${fixtureId}`
  ], {
    cwd: path.join(directory, "python"),
    encoding: "utf8",
    env: pythonEnvironment(),
    timeout: 120000
  });
  for (const fixtureId of ["representative-compiled-body", "representative-graph-outcome"]) {
    const observed = run(codegenDir, fixtureId);
    const expected = run(executeDir, fixtureId);
    assert.equal(observed.status, 0, observed.stderr || observed.stdout);
    assert.equal(expected.status, 0, expected.stderr || expected.stdout);
    const observedResult = JSON.parse(observed.stdout.trim().split(/\r?\n/).at(-1));
    const expectedResult = JSON.parse(expected.stdout.trim().split(/\r?\n/).at(-1));
    assert.equal(observedResult.disposition, expectedResult.disposition, fixtureId);
    assert.equal(observedResult.graphExecution.outcomeVariant, expectedResult.graphExecution.outcomeVariant, fixtureId);
    assert.deepEqual(observedResult.outcome, expectedResult.outcome, fixtureId);
  }
});

function pythonRoutingCell(id, options = {}) {
  const altitude = options.altitude ?? "mechanic";
  return {
    cellId: id,
    semanticAddress: `fixture/${id}`,
    altitude,
    parentCellId: options.parentCellId ?? null,
    input: { portId: `${id}:input`, contractId: options.inputContract ?? "semantic-value.v1" },
    execution: {
      kind: options.kind ?? (altitude === "scenario" ? "scenario" : "mechanic"),
      authorityId: options.authorityId ?? `authority:${id}`,
      authorityDigest: `sha256:${"c".repeat(64)}`,
      protocolRef: "cell-execution-protocol.v1",
      ...(options.slot === false ? {} : { providerSlotId: `slot:${id}` }),
      ...(options.configuration ? { configuration: options.configuration } : {})
    },
    outcome: {
      portId: `${id}:outcome`,
      contractId: options.outcomeContract ?? "semantic-value.v1",
      variants: options.variants ?? ["SUCCESS"]
    },
    sourcePointers: [`fixture.json#/${id}`],
    sourceAuthorityDigests: [`sha256:${"c".repeat(64)}`]
  };
}

function pythonRoutingEdge(edgeId, kind, from, to, options = {}) {
  return {
    edgeId,
    kind,
    from: { cellId: from.cellId, portId: `${from.cellId}:outcome` },
    to: { cellId: to.cellId, portId: kind === "return" ? `${to.cellId}:outcome` : `${to.cellId}:input` },
    edgeContractId: options.edgeContractId ?? to.input.contractId,
    authorityDigest: `sha256:${"c".repeat(64)}`,
    sourcePointers: [`fixture.json#/edges/${edgeId}`],
    ...(options.groupId ? { groupId: options.groupId } : {}),
    ...(options.joinSlotId ? { joinSlotId: options.joinSlotId } : {}),
    ...(options.selectsVariant ? { selectsVariant: options.selectsVariant } : {}),
    ...(options.bindingAuthorityId ? { bindingAuthorityId: options.bindingAuthorityId } : {})
  };
}

function pythonRoutingFixtures() {
  return {
    fixtureType: "consumer-capability-fixtures.v1",
    fixtures: [
      {
        fixtureId: "routing-broadcast-join",
        input: { ticket: "T-1" },
        expected: {
          disposition: "terminated",
          scenarioSequence: ["fanout"],
          outcomeVariant: "TERMINAL",
          outcomeAssertions: [
            { path: "selected", operator: "equals", value: "accepted" },
            { path: "carried.ok", operator: "equals", value: true },
            { path: "carried.buffer.left.wrapped.leg", operator: "equals", value: "left" },
            { path: "carried.buffer.right.leg", operator: "equals", value: "right" }
          ]
        }
      },
      {
        fixtureId: "routing-failure",
        input: { ticket: "T-2" },
        portOutcomes: { "fault-port": { status: "FAILURE", error: { code: "ROUTED_FAULT" } } },
        expected: {
          disposition: "rejected",
          scenarioSequence: ["fanout"],
          outcomeVariant: "OUTCOME_REJECTED",
          outcomeAssertions: [{ path: "handled", operator: "equals", value: true }]
        }
      },
      {
        fixtureId: "routing-input-rejected",
        input: { other: true },
        expected: { disposition: "rejected", scenarioSequence: ["fanout"], outcomeVariant: "INPUT_REJECTED" }
      }
    ]
  };
}

function pythonRoutingPlan() {
  const D = `sha256:${"c".repeat(64)}`;
  const scenario = pythonRoutingCell("cell:scenario:fanout", {
    altitude: "scenario", slot: false, inputContract: "request.v1", outcomeContract: "result.v1", variants: ["TERMINAL"]
  });
  const parent = scenario.cellId;
  const fanout = pythonRoutingCell("cell:mechanic:fanout", { parentCellId: parent, configuration: { op: "path", from: "input", path: "" } });
  const left = pythonRoutingCell("cell:mechanic:left", { parentCellId: parent, configuration: { op: "literal", value: { leg: "left" } } });
  const right = pythonRoutingCell("cell:mechanic:right", { parentCellId: parent, configuration: { op: "literal", value: { leg: "right" } } });
  const fault = pythonRoutingCell("cell:mechanic:fault", { parentCellId: parent, configuration: { op: "literal", value: { leg: "fault" }, portId: "fault-port" } });
  const joined = pythonRoutingCell("cell:mechanic:joined", {
    parentCellId: parent,
    outcomeContract: "joined.v1",
    configuration: {
      op: "object",
      fields: {
        ok: { op: "literal", value: true },
        outcomeVariant: { op: "literal", value: "accept" },
        buffer: { op: "path", from: "input", path: "" }
      }
    }
  });
  const accepted = pythonRoutingCell("cell:mechanic:accepted", {
    parentCellId: parent,
    configuration: { op: "object", fields: { selected: { op: "literal", value: "accepted" }, carried: { op: "path", from: "input", path: "" } } }
  });
  const fallback = pythonRoutingCell("cell:mechanic:fallback", {
    parentCellId: parent,
    configuration: { op: "object", fields: { selected: { op: "literal", value: "fallback" }, carried: { op: "path", from: "input", path: "" } } }
  });
  const handled = pythonRoutingCell("cell:mechanic:handled", {
    parentCellId: parent,
    outcomeContract: "joined.v1",
    configuration: { op: "literal", value: { handled: true } }
  });
  const broadcastEdges = [left, right, fault].map((target) =>
    pythonRoutingEdge(`edge:broadcast:${target.cellId}`, "broadcast", fanout, target, { groupId: "group:fanout" }));
  const joinLeft = pythonRoutingEdge("edge:join:left", "join", left, joined, { groupId: "group:join", joinSlotId: "left", bindingAuthorityId: "binding:left" });
  const joinRight = pythonRoutingEdge("edge:join:right", "join", right, joined, { groupId: "group:join", joinSlotId: "right" });
  const failureEdge = pythonRoutingEdge("edge:failure:fault", "failure", fault, handled, { groupId: "group:fault" });
  const acceptEdge = pythonRoutingEdge("edge:selection:accept", "selection", joined, accepted, { groupId: "group:decide", selectsVariant: "ACCEPT" });
  const declineEdge = pythonRoutingEdge("edge:selection:decline", "selection", joined, fallback, { groupId: "group:decide", selectsVariant: "DECLINE" });
  const cells = [scenario, fanout, left, right, fault, joined, accepted, fallback, handled];
  return {
    executionEmbodimentPlanType: "consumer-execution-embodiment-plan.v3",
    target: "python",
    capabilityId: "pattern-routing-capability",
    canonicalGraph: {
      graphType: "sda-semantic-execution-graph.v1",
      graphId: "graph:pattern-routing",
      graphVersion: "1.0.0",
      rootCellId: scenario.cellId,
      authority: { capabilityId: "pattern-routing-capability", authorityDigest: D, sourceRefs: ["fixture.json"] },
      cells,
      edges: [...broadcastEdges, joinLeft, joinRight, failureEdge, acceptEdge, declineEdge],
      decompositions: [{
        parentCellId: scenario.cellId,
        entryCellIds: [fanout.cellId],
        exitCellIds: [accepted.cellId],
        returnBindingAuthorityId: "binding:return:fanout"
      }],
      edgeGroups: [
        { groupId: "group:fanout", kind: "broadcast", edgeIds: broadcastEdges.map((item) => item.edgeId), policy: "all" },
        {
          groupId: "group:join", kind: "join", edgeIds: [joinLeft.edgeId, joinRight.edgeId],
          policy: "all-required", joinCellId: joined.cellId, requiredSlotIds: ["left", "right"]
        },
        { groupId: "group:fault", kind: "failure", edgeIds: [failureEdge.edgeId] },
        {
          groupId: "group:decide", kind: "selection", edgeIds: [acceptEdge.edgeId, declineEdge.edgeId],
          policy: "exactly-one", exhaustive: true, exclusive: true, defaultEdgeId: declineEdge.edgeId
        }
      ],
      recurrenceAuthorities: [],
      requiredProviderSlots: cells
        .filter((item) => item.altitude !== "scenario")
        .map((item) => ({ slotId: item.execution.providerSlotId, cellId: item.cellId, mechanicId: "literal", profileConstraints: ["deterministic"] }))
    },
    canonicalGraphDigest: D,
    realizationOverlay: {
      overlayType: "execution-graph-realization-overlay.v1",
      overlayId: "overlay:pattern-routing",
      graphId: "graph:pattern-routing",
      canonicalGraphDigest: D,
      targetId: "python",
      providerBindings: [],
      physicalCells: [],
      physicalEdges: []
    },
    realizedGraphDigest: D,
    sourceMap: Object.fromEntries(cells.map((item) => [item.cellId, ["fixture.json"]])),
    contractCatalog: {
      authorityType: "consumer-contract-authorities.v1",
      contracts: {
        "request.v1": {
          schemaRef: "request.v1.schema.json",
          schema: {
            $id: "https://schemas.scenario-driven.dev/fixture/request.v1.schema.json",
            type: "object", required: ["ticket"], properties: { ticket: { type: "string" } }
          }
        },
        "result.v1": {
          schemaRef: "result.v1.schema.json",
          schema: { $id: "https://schemas.scenario-driven.dev/fixture/result.v1.schema.json", type: "object" }
        },
        "joined.v1": {
          schemaRef: "joined.v1.schema.json",
          schema: {
            $id: "https://schemas.scenario-driven.dev/fixture/joined.v1.schema.json",
            type: "object", required: ["ok"], properties: { ok: { type: "boolean" }, buffer: { type: "object" } }
          }
        }
      }
    },
    bindingAuthorities: [{
      id: "binding:left",
      inputContract: { contractId: "semantic-value.v1" },
      outputContract: { contractId: "semantic-value.v1" },
      kind: "binding",
      binding: {
        projectionId: "binding:left",
        platformCapabilityId: "sda-authority-state-projection.v1",
        configuration: { expression: { op: "object", fields: { wrapped: { op: "path", from: "input", path: "" } } } }
      }
    }]
  };
}

test("the python carrier walker resolves broadcast, join and disposition topology", async (t) => {
  const executable = pythonExecutable();
  if (!executable) return t.skip("required Python toolchain is not available");
  const { PythonCapabilityExecutionEmitter } = await loadModule("consumer-projection/projection/python/capability-execution-emitter.js");
  const { MechanicRegistry } = await loadModule("consumer-projection/projection/mechanic-registry.js");
  const registry = MechanicRegistry.load(REPO_ROOT, "python");
  const plan = pythonRoutingPlan();
  const fixtures = pythonRoutingFixtures();
  const files = new PythonCapabilityExecutionEmitter().emit({
    repositoryRoot: REPO_ROOT,
    workspaceRoot: TEST_WORKSPACE,
    plan,
    registry,
    fixtures,
    interfaceAuthority: {
      interfaceAuthorityType: "consumer-interface-authority.v1",
      interfaces: [],
      portBindings: [],
      projectionBindings: []
    },
    sourcePointers: ["consumer-workspace.authority.json"]
  });

  const contracts = JSON.parse(fileContent(files, "python/capability-contracts.json"));
  assert.ok(contracts.contracts["request.v1"] && contracts.contracts["joined.v1"]);
  const bindings = JSON.parse(fileContent(files, "python/capability-bindings.json"));
  assert.equal(bindings.length, 1);
  assert.equal(bindings[0].id, "binding:left");

  const carrier = JSON.parse(fileContent(files, "python/capability-carrier.json"));
  const projection = carrier.eventExecutionProjections[0];
  const route = (fromCellId, toCellId) => {
    const found = projection.routes.find((item) => item.fromCellId === fromCellId && item.toCellId === toCellId);
    assert.ok(found, `${fromCellId} -> ${toCellId}`);
    return found;
  };
  assert.equal(route("cell:mechanic:fanout", "cell:mechanic:left").edgeKind, "broadcast");
  assert.equal(route("cell:mechanic:fanout", "cell:mechanic:left").groupId, "group:fanout");
  assert.equal(route("cell:mechanic:left", "cell:mechanic:joined").edgeKind, "join");
  assert.equal(route("cell:mechanic:left", "cell:mechanic:joined").joinSlotId, "left");
  assert.equal(route("cell:mechanic:left", "cell:mechanic:joined").bindingAuthorityId, "binding:left");
  assert.equal(route("cell:mechanic:fault", "cell:mechanic:handled").edgeKind, "failure");
  assert.equal(route("cell:mechanic:joined", "cell:mechanic:accepted").edgeKind, "selection");
  assert.equal(route("cell:mechanic:joined", "cell:mechanic:accepted").selectsVariant, "accept");
  const patterns = JSON.parse(fileContent(files, "python/execution-patterns.json"));
  assert.ok(patterns.patterns.some((pattern) => pattern.patternType === "broadcast"));
  assert.ok(patterns.patterns.some((pattern) => pattern.patternType === "join" && pattern.join.joinCellId === "cell:mechanic:joined"));
  assert.ok(patterns.patterns.some((pattern) => pattern.patternType === "failure"));
  assert.ok(patterns.patterns.some((pattern) => pattern.patternType === "selection"));

  const body = fileContent(files, "python/consumer-execution.generated.py");
  assert.ok(body.includes("_plan_contract_admission"));
  assert.ok(body.includes("PATTERN_RESOLVERS.get(\"join\")"));
  assert.ok(body.includes("slotValues"));
  assert.ok(body.includes("INPUT_REJECTED"));
  assert.ok(body.includes("OUTCOME_REJECTED"));

  const projected = path.join(TEST_WORKSPACE, "projected-routing");
  writeProjection(projected, files, fixtures);
  const seam = path.join(projected, "python", "consumer.generated.py");
  const run = spawnSync(executable, [seam, "--test"], {
    cwd: path.dirname(seam),
    encoding: "utf8",
    env: pythonEnvironment(),
    timeout: 120000
  });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const proof = JSON.parse(run.stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(proof.disposition, "ADMITTED", JSON.stringify(proof.fixtures));
  for (const fixture of proof.fixtures) {
    assert.equal(fixture.disposition, "PASS", `${fixture.fixtureId}: ${JSON.stringify(fixture.findings)}`);
  }
  const broadcastJoin = proof.fixtures.find((fixture) => fixture.fixtureId === "routing-broadcast-join");
  assert.deepEqual(broadcastJoin.actualOutcome.carried.buffer, {
    left: { wrapped: { leg: "left" } },
    right: { leg: "right" }
  });
  const failure = proof.fixtures.find((fixture) => fixture.fixtureId === "routing-failure");
  assert.equal(failure.actualDisposition, "rejected");
  assert.deepEqual(failure.actualOutcome, { handled: true });
  const rejected = proof.fixtures.find((fixture) => fixture.fixtureId === "routing-input-rejected");
  assert.equal(rejected.actualDisposition, "rejected");
  assert.deepEqual(rejected.actualOutcome, { other: true });

  const observed = spawnSync(executable, [seam, "--fixture=routing-broadcast-join"], {
    cwd: path.dirname(seam),
    encoding: "utf8",
    env: pythonEnvironment(),
    timeout: 120000
  });
  assert.equal(observed.status, 0, observed.stderr || observed.stdout);
  const observedResult = JSON.parse(observed.stdout.trim().split(/\r?\n/).at(-1));
  const timedRecords = assertCompleteTiming(observedResult.graphExecution, "python topology");
  assert.equal(timingContractDigest(observedResult.graphExecution), TIMING_CONTRACT_DIGEST, "python timing contract");
  assert.ok(assertResolverTestimonyShape(observedResult.graphExecution, "python topology")
    .some((record) => record.patternType === "join"), "python topology join resolver testimony");
  recordResolverTestimonyShape("python", observedResult.graphExecution);
  t.diagnostic(`python projected timing: ${timedRecords} records, shape digest ${timingShapeDigest(observedResult.graphExecution)}`);
});

function pythonChainingFixtures() {
  return {
    fixtureType: "consumer-capability-fixtures.v1",
    fixtures: [
      {
        fixtureId: "chaining-terminal",
        input: { ticket: "T-1", accepted: true },
        expected: {
          disposition: "terminated",
          scenarioSequence: ["first", "second"],
          outcomeVariant: "TERMINAL",
          outcomeAssertions: [
            { path: "ticket", operator: "equals", value: "T-1" },
            { path: "accepted", operator: "equals", value: true }
          ]
        }
      },
      {
        fixtureId: "chaining-input-rejected",
        input: { other: true },
        expected: { disposition: "rejected", scenarioSequence: ["first"], outcomeVariant: "INPUT_REJECTED" }
      },
      {
        fixtureId: "chaining-outcome-rejected",
        input: { ticket: "T-2", accepted: "yes" },
        expected: { disposition: "rejected", scenarioSequence: ["first", "second"], outcomeVariant: "OUTCOME_REJECTED" }
      }
    ]
  };
}

function pythonChainingPlan() {
  const D = `sha256:${"d".repeat(64)}`;
  const first = pythonRoutingCell("cell:scenario:first", {
    altitude: "scenario", slot: false, inputContract: "request.v1", outcomeContract: "request.v1", variants: ["TERMINAL"]
  });
  const second = pythonRoutingCell("cell:scenario:second", {
    altitude: "scenario", slot: false, inputContract: "request.v1", outcomeContract: "result.v1", variants: ["TERMINAL"]
  });
  const firstChild = pythonRoutingCell("cell:mechanic:first.child", {
    parentCellId: first.cellId, configuration: { op: "path", from: "input", path: "" }
  });
  const secondChild = pythonRoutingCell("cell:mechanic:second.child", {
    parentCellId: second.cellId, configuration: { op: "path", from: "input", path: "" }
  });
  const transition = pythonRoutingEdge("edge:transition:first-second", "sequence", first, second, { edgeContractId: "request.v1" });
  const cells = [first, second, firstChild, secondChild];
  return {
    executionEmbodimentPlanType: "consumer-execution-embodiment-plan.v3",
    target: "python",
    capabilityId: "chaining-capability",
    canonicalGraph: {
      graphType: "sda-semantic-execution-graph.v1",
      graphId: "graph:chaining",
      graphVersion: "1.0.0",
      rootCellId: first.cellId,
      authority: { capabilityId: "chaining-capability", authorityDigest: D, sourceRefs: ["fixture.json"] },
      cells,
      edges: [transition],
      decompositions: [
        { parentCellId: first.cellId, entryCellIds: [firstChild.cellId], exitCellIds: [firstChild.cellId], returnBindingAuthorityId: "binding:return:first" },
        { parentCellId: second.cellId, entryCellIds: [secondChild.cellId], exitCellIds: [secondChild.cellId], returnBindingAuthorityId: "binding:return:second" }
      ],
      edgeGroups: [],
      recurrenceAuthorities: [],
      requiredProviderSlots: [firstChild, secondChild].map((item) => ({
        slotId: item.execution.providerSlotId, cellId: item.cellId, mechanicId: "path", profileConstraints: ["deterministic"]
      }))
    },
    canonicalGraphDigest: D,
    realizationOverlay: {
      overlayType: "execution-graph-realization-overlay.v1",
      overlayId: "overlay:chaining",
      graphId: "graph:chaining",
      canonicalGraphDigest: D,
      targetId: "python",
      providerBindings: [],
      physicalCells: [],
      physicalEdges: []
    },
    realizedGraphDigest: D,
    sourceMap: Object.fromEntries(cells.map((item) => [item.cellId, ["fixture.json"]])),
    contractCatalog: {
      authorityType: "consumer-contract-authorities.v1",
      contracts: {
        "request.v1": {
          schemaRef: "request.v1.schema.json",
          schema: {
            $id: "https://schemas.scenario-driven.dev/fixture/request.v1.schema.json",
            type: "object", required: ["ticket"], properties: { ticket: { type: "string" }, accepted: {} }
          }
        },
        "result.v1": {
          schemaRef: "result.v1.schema.json",
          schema: {
            $id: "https://schemas.scenario-driven.dev/fixture/result.v1.schema.json",
            type: "object", required: ["accepted"], properties: { accepted: { type: "boolean" }, ticket: { type: "string" } }
          }
        }
      }
    },
    bindingAuthorities: []
  };
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function canonicalDigest(value) {
  return `sha256:${crypto.createHash("sha256").update(canonicalJson(value)).digest("hex")}`;
}

test("the python carrier walker chains scenarios and admits scenario boundaries", async (t) => {
  const executable = pythonExecutable();
  if (!executable) return t.skip("required Python toolchain is not available");
  const { PythonCapabilityExecutionEmitter } = await loadModule("consumer-projection/projection/python/capability-execution-emitter.js");
  const { MechanicRegistry } = await loadModule("consumer-projection/projection/mechanic-registry.js");
  const registry = MechanicRegistry.load(REPO_ROOT, "python");
  const plan = pythonChainingPlan();
  const fixtures = pythonChainingFixtures();
  const files = new PythonCapabilityExecutionEmitter().emit({
    repositoryRoot: REPO_ROOT,
    workspaceRoot: TEST_WORKSPACE,
    plan,
    registry,
    fixtures,
    interfaceAuthority: {
      interfaceAuthorityType: "consumer-interface-authority.v1",
      interfaces: [],
      portBindings: [],
      projectionBindings: []
    },
    sourcePointers: ["consumer-workspace.authority.json"]
  });

  const carrier = JSON.parse(fileContent(files, "python/capability-carrier.json"));
  assert.equal(carrier.scenarioCells.length, 2);
  const transition = carrier.scenarioCells
    .find((cell) => cell.scenarioId === "first").routes
    .find((route) => route.targetScenarioId === "second");
  assert.ok(transition, "scenario transition route");
  assert.equal(transition.fromCellId, "cell:scenario:first");
  assert.equal(transition.toCellId, "cell:scenario:second");
  assert.equal(transition.semanticProgress, "narrowing");

  const body = fileContent(files, "python/consumer-execution.generated.py");
  assert.ok(body.includes("_CELL_TESTIMONY"));
  assert.ok(body.includes("_EDGE_TESTIMONY"));
  assert.ok(body.includes("outcomeDigest"));
  assert.ok(body.includes("\"route:\""));

  const projected = path.join(TEST_WORKSPACE, "projected-chaining");
  writeProjection(projected, files, fixtures);
  const seam = path.join(projected, "python", "consumer.generated.py");
  const run = (argv) => spawnSync(executable, [seam, ...argv], {
    cwd: path.dirname(seam),
    encoding: "utf8",
    env: pythonEnvironment(),
    timeout: 120000
  });

  const proofRun = run(["--test"]);
  assert.equal(proofRun.status, 0, proofRun.stderr || proofRun.stdout);
  const proof = JSON.parse(proofRun.stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(proof.disposition, "ADMITTED", JSON.stringify(proof.fixtures));
  for (const fixture of proof.fixtures) {
    assert.equal(fixture.disposition, "PASS", `${fixture.fixtureId}: ${JSON.stringify(fixture.findings)}`);
  }

  const terminalRun = run(["--fixture=chaining-terminal"]);
  assert.equal(terminalRun.status, 0, terminalRun.stderr || terminalRun.stdout);
  const chained = JSON.parse(terminalRun.stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(chained.disposition, "terminated");
  assert.deepEqual(chained.executions.map((execution) => execution.scenarioId), ["first", "second"]);
  assert.deepEqual(chained.outcome, { ticket: "T-1", accepted: true });
  assert.equal(chained.outcomeVariant, "TERMINAL");
  const edgeIds = chained.graphExecution.edgeTestimony.map((edge) => edge.edgeId);
  assert.ok(edgeIds.includes("route:cell:scenario:first->cell:scenario:second"), JSON.stringify(edgeIds));
  for (const cellId of ["cell:mechanic:first.child", "cell:mechanic:second.child"]) {
    const cell = chained.graphExecution.cellTestimony.find((entry) => entry.cellId === cellId);
    assert.ok(cell, cellId);
    assert.equal(cell.providerProfileId, "sda-semantic-value-graph-provider.v1");
    assert.equal(cell.outcomeDigest, canonicalDigest(chained.outcome));
  }

  const inputRejectedRun = run(["--fixture=chaining-input-rejected"]);
  assert.equal(inputRejectedRun.status, 0, inputRejectedRun.stderr || inputRejectedRun.stdout);
  const inputRejected = JSON.parse(inputRejectedRun.stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(inputRejected.disposition, "rejected");
  assert.equal(inputRejected.outcomeVariant, "INPUT_REJECTED");
  assert.deepEqual(inputRejected.executions.map((execution) => execution.scenarioId), ["first"]);
  assert.deepEqual(inputRejected.graphExecution.cellTestimony, []);

  const outcomeRejectedRun = run(["--fixture=chaining-outcome-rejected"]);
  assert.equal(outcomeRejectedRun.status, 0, outcomeRejectedRun.stderr || outcomeRejectedRun.stdout);
  const outcomeRejected = JSON.parse(outcomeRejectedRun.stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(outcomeRejected.disposition, "rejected");
  assert.equal(outcomeRejected.outcomeVariant, "OUTCOME_REJECTED");
  assert.deepEqual(outcomeRejected.executions.map((execution) => execution.scenarioId), ["first", "second"]);
  assert.ok(outcomeRejected.graphExecution.cellTestimony.some((cell) =>
    cell.cellId === "cell:mechanic:second.child" && cell.disposition === "completed"));

  const canonicalCellIds = plan.canonicalGraph.cells.map((cell) => cell.cellId);
  recordCrossTargetEvidence("python", "chaining-terminal", chained, canonicalCellIds);
  recordCrossTargetEvidence("python", "chaining-input-rejected", inputRejected, canonicalCellIds);
  recordCrossTargetEvidence("python", "chaining-outcome-rejected", outcomeRejected, canonicalCellIds);
});

test("the estate equity plan executes the python emitted body end-to-end", {
  skip: process.env.SFX_EMBODY_ROOT ? false : "SFX_EMBODY_ROOT is not set"
}, async (t) => {
  const executable = pythonExecutable();
  if (!executable) return t.skip("required Python toolchain is not available");
  const workspace = path.join(process.env.SFX_EMBODY_ROOT, "embodiments", "resolve-equity-market-price-evidence");
  const { projectConsumerCapability } = await loadModule("interfaces/consumer-projection/project.js");
  const projection = await projectConsumerCapability(workspace, {
    repositoryRoot: REPO_ROOT,
    projectionTargets: ["python"],
    fullMechanics: true
  });
  const seam = path.join(projection.outDir, "python", "consumer.generated.py");
  const execution = spawnSync(executable, [seam, "--fixture=equity-qqq-evidence-resolves"], {
    cwd: path.dirname(seam),
    encoding: "utf8",
    env: pythonEnvironment(),
    timeout: 300000
  });
  assert.equal(execution.status, 0, execution.stderr || execution.stdout);
  const result = JSON.parse(execution.stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(result.disposition, "terminated");
  assert.equal(result.graphExecution.outcomeVariant, "EQUITY_MARKET_PRICE_EVIDENCE_RESOLVED");
  assertLiveResolution(result);
  const pythonDir = path.join(projection.outDir, "python");
  const carrierPath = path.join(pythonDir, "capability-carrier.json");
  const patternPath = path.join(pythonDir, "execution-patterns.json");
  const operationPath = path.join(pythonDir, "execution-operations.json");
  for (const sidecar of [carrierPath, patternPath, operationPath, path.join(pythonDir, "capability-operations.generated.py")]) {
    assert.ok(fs.existsSync(sidecar), sidecar);
  }
  const carrier = JSON.parse(fs.readFileSync(carrierPath, "utf8"));
  assert.equal(carrier.carrierType, "fractal-execution-carrier.v1");
  assert.equal(carrier.capabilityId, "resolve-equity-market-price-evidence");
  assert.equal(carrier.truncated, undefined);
  assert.equal(carrier.eventExecutionProjections.some((item) => item.parentScenarioId === "resolve-equity-market-price-evidence"), true);
  const patterns = JSON.parse(fs.readFileSync(patternPath, "utf8"));
  assert.equal(patterns.catalogType, "execution-pattern-catalog.v1");
  assert.equal(patterns.patterns.some((item) => item.patternType === "selection"), true);
  assert.equal(patterns.patterns.some((item) => item.patternType === "recurrence"), true);
  const bodyPath = path.join(pythonDir, "consumer-execution.generated.py");
  const body = fs.readFileSync(bodyPath, "utf8");
  assert.ok(body.includes("capability-carrier.json"));
  assert.ok(body.includes("execution-patterns.json"));
  assert.ok(body.includes("capability-operations.generated.py"));
  assert.ok(body.includes("scenario_kernel.platform.execution_pattern_resolvers"));
  const operationsPath = path.join(pythonDir, "capability-operations.generated.py");
  assert.ok(fs.readFileSync(operationsPath, "utf8").includes("execution-operations.json"));
  for (const relativePath of [
    "python/capability-carrier.json",
    "python/execution-patterns.json",
    "python/execution-operations.json",
    "python/capability-operations.generated.py",
    "python/consumer-execution.generated.py"
  ]) {
    const planFile = projection.plan.files.find((file) => file.relativePath === relativePath);
    assert.ok(planFile, relativePath);
    assert.match(planFile.digest, /^sha256:[0-9a-f]{64}$/, relativePath);
    assert.ok(planFile.sourcePointers.length > 0, relativePath);
    assert.equal(JSON.stringify(planFile.content).includes("graph-v1-compatibility-provider"), false, relativePath);
  }
  const pythonFile = projection.plan.files.find((file) => file.relativePath === "python/consumer-execution.generated.py");
  assert.ok(pythonFile && /^sha256:[0-9a-f]{64}$/.test(pythonFile.digest), "python execution body digest");
  assert.ok(pythonFile.sourcePointers.length > 0, "python execution body sourcePointers");
  const manifest = JSON.parse(fs.readFileSync(path.join(projection.outDir, "projection-manifest.json"), "utf8"));
  for (const relativePath of [
    "python/capability-carrier.json",
    "python/execution-patterns.json",
    "python/execution-operations.json",
    "python/capability-operations.generated.py",
    "python/consumer-execution.generated.py"
  ]) {
    const manifestFile = manifest.files.find((file) => file.path === relativePath);
    assert.ok(manifestFile, `${relativePath} manifest entry`);
    assert.match(manifestFile.digest, /^sha256:[0-9a-f]{64}$/, relativePath);
    assert.ok(manifestFile.sourcePointers.length > 0, relativePath);
  }
  const manifestFile = manifest.files.find((file) => file.path === "python/consumer-execution.generated.py");
  assert.equal(manifestFile.digest, pythonFile.digest);
  assert.equal(projection.plan.files.some((file) => JSON.stringify(file.content).includes("graph-v1-compatibility-provider")), false);
});

// The cross-target assertion the estate retires its projector-side testimony
// verifier against: every projected target that executed the shared chaining
// fixtures produces one observed path digest for each fixture, the same
// canonical observed cell-id set, and one resolver testimony record shape.
// Targets absent from the evidence (missing toolchain) are reported, never
// silently treated as equal.
test("all projected targets agree on the shared fixture observed path digest, canonical cell-id set and resolver testimony shape", (t) => {
  const targets = [...crossTargetEvidence.keys()].sort();
  assert.ok(targets.length >= 2, `expected at least two projected targets, observed ${targets.join(", ") || "none"}`);
  const [reference, ...others] = targets;
  const referenceEvidence = crossTargetEvidence.get(reference);
  assert.ok(referenceEvidence.digests.size > 0, `${reference} recorded no shared fixture digest`);
  assert.ok(referenceEvidence.shapes.size > 0, `${reference} recorded no resolver testimony shape`);
  assert.ok(referenceEvidence.cellIds.size > 0, `${reference} recorded no observed cell ids`);
  for (const target of others) {
    const observed = crossTargetEvidence.get(target);
    for (const [fixtureId, digest] of referenceEvidence.digests) {
      assert.ok(observed.digests.has(fixtureId), `${target} did not execute ${fixtureId}`);
      assert.equal(observed.digests.get(fixtureId), digest, `${target} vs ${reference} observedPathDigest for ${fixtureId}`);
      assert.deepEqual(observed.cellIds.get(fixtureId), referenceEvidence.cellIds.get(fixtureId),
        `${target} vs ${reference} observed cell ids for ${fixtureId}`);
    }
    assert.deepEqual([...observed.shapes].sort(), [...referenceEvidence.shapes].sort(),
      `${target} vs ${reference} resolver testimony shape`);
  }
  t.diagnostic(`cross-target observed path digests: ${targets.map((target) =>
    `${target} ${JSON.stringify(Object.fromEntries(crossTargetEvidence.get(target).digests))}`).join("; ")}`);
  t.diagnostic(`cross-target observed cell-id counts: ${targets.map((target) =>
    `${target} ${JSON.stringify(Object.fromEntries([...crossTargetEvidence.get(target).cellIds].map(([fixtureId, ids]) => [fixtureId, ids.length])))}`).join("; ")}`);
});
