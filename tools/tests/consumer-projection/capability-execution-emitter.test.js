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
  cachedCsharp = { plan, files, registry };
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
  for (const referenced of ["capability-carrier.json", "execution-patterns.json", "execution-operations.json", "capability-fixtures.json"]) {
    assert.ok(body.includes(referenced), referenced);
  }
  assert.ok(body.includes("ExecutionPatternResolvers.Execute"));
  assert.ok(body.includes("CapabilityOperations.Invoke("));
  assert.ok(body.includes("GovernedEffectPorts.DispatchAsync("));
  const operations = files.find((file) => file.relativePath === "csharp/CapabilityOperations.generated.cs").content;
  assert.ok(operations.includes("public static class CapabilityOperations"));
  assert.ok(operations.includes("private static JsonNode? Operation0("));
  const carrier = JSON.parse(files.find((file) => file.relativePath === "csharp/capability-carrier.json").content);
  assert.equal(carrier.carrierType, "fractal-execution-carrier.v1");
  assert.equal(carrier.capabilityId, "representative-capability");
  const patternDocument = JSON.parse(files.find((file) => file.relativePath === "csharp/execution-patterns.json").content);
  assert.equal(patternDocument.catalogType, "execution-pattern-catalog.v1");
  assert.ok(patternDocument.resolvers.some((resolver) => resolver.patternType === "selection" && resolver.mode === "execute"));
  const operationDocument = JSON.parse(files.find((file) => file.relativePath === "csharp/execution-operations.json").content);
  assert.equal(operationDocument.operationCatalogType, "execution-operation-catalog.v1");
  assert.equal(operationDocument.capabilityId, "representative-capability");
  assert.ok(operationDocument.operations.length > 0);
  assert.ok(operationDocument.operations.some((operation) => typeof operation.expression === "object" && operation.expression !== null));
  assert.ok(operationDocument.operations.some((operation) => operation.configuration !== null && operation.expression === null));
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
