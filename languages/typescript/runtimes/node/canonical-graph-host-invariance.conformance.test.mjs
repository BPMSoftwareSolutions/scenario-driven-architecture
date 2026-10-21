import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeGraph } from "@sda/semantic-execution-graph-resolver";
import { executeDatabaseCommand } from "../../src/kernel/bootstrap/command-carrier.mjs";
import { invokeDeclaredCapabilityInSession } from "../../src/kernel/bootstrap/invocation-boot.mjs";
import { DATA_ACCESS_AUTHORITY_GROUND_READ } from "../../src/kernel/bootstrap/data-access.mjs";
import { compileSemanticExecutionGraph } from "./semantic-execution-graph-compilation-provider.mjs";

// The U3 vector (conformance/execution-graph/canonical-graph-host-invariance.v1.json):
// one declaration compiles to one canonicalGraphDigest on every host. The
// Node harness drives the language boot, not only the compiler: the
// capability-authority read returns the fixture's `sources` as `graph_source`,
// the command operation row declares stopWhen.stateMember = canonicalGraph,
// and the compile port runs the real compilation provider. The invocation boot
// is covered as the second former expansion site.
//
// Host facts (profile and data roots, environment variables, boot locator
// bindings, OS locale) are realization inputs: they may change which physical
// vault file a provider opens, never the canonical graph bytes.

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const readJson = name => JSON.parse(fs.readFileSync(path.join(REPOSITORY_ROOT, name), "utf8"));
// The CLI invocation contract is declared authority; this conformance host reads
// the same admitted document the kernel resolves from its retained row.
const CLI_INVOCATION_CONTRACT = readJson("kernel/contracts/cli/cli-invocation-contract.v1.json");
const vector = readJson("conformance/execution-graph/canonical-graph-host-invariance.v1.json");
const hostLocatorFixture = readJson(vector.fixtureRefs.hostLocator);
const stringOrderFixture = readJson(vector.fixtureRefs.stringOrder);
const capabilityShapedFixture = readJson(vector.fixtureRefs.capabilityShaped);
const vectorOf = vectorId => vector.vectors.find(item => item.vectorId === vectorId);

// The estate declares a graph source in either shape: the flat shape
// (top-level capabilityId/rootScenarioId) or the capability-shaped object
// (`capability` object plus top-level scenarios) the compilation provider's
// duck-typed fast path recognises. These accessors read both.
const fixtureCapabilityId = sources => sources.capability?.capabilityId ?? sources.capabilityId;
const fixtureRootScenarioId = sources => sources.capability?.rootScenarioId ?? sources.rootScenarioId;

const SNAPSHOT_ID = "snapshot:canonical-graph-host-invariance";
const PROJECTION_DIGEST = `sha256:${"0".repeat(64)}`;
const VIEW_DEFINITION_DIGEST = `sha256:${"1".repeat(64)}`;
const COMPILATION_PORT_ID = "sda-semantic-execution-graph-compilation-port.v1";
const RUN_DECLARED_GRAPH_ID = "run-declared-graph";

const HOST_ENVIRONMENT_KEYS = ["USERPROFILE", "HOME", "LOCALAPPDATA", "APPDATA", "XDG_DATA_HOME", "LANG", "LC_ALL"];

// Host environments are applied sequentially and restored after each run: the
// boot must reach the same digest whether the host profile points at alpha,
// beta or a redirected LOCALAPPDATA. The tests in this file never overlap.
async function withHostEnvironment(environment, work) {
  const saved = new Map(HOST_ENVIRONMENT_KEYS.map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(environment)) process.env[key] = value;
  try { return await work(); }
  finally {
    for (const key of HOST_ENVIRONMENT_KEYS) {
      const value = saved.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function authorityResult(recordsets) {
  return { recordsets, snapshotId: SNAPSHOT_ID, projectionDigest: PROJECTION_DIGEST, viewDefinitionDigest: VIEW_DEFINITION_DIGEST };
}

// The declared capability-authority read for a graph source: the estate shape
// the compiler consumes, exactly as the read returns it.
function fixtureBundle(sources) {
  return { authority: authorityResult([[{ scenario_id: fixtureRootScenarioId(sources), graph_source: JSON.stringify(sources) }]]),
    closure: authorityResult([[]]), mechanics: authorityResult([[]]), graphSource: structuredClone(sources) };
}

// The run-declared-graph authority: its one declared operation invokes the
// compilation port with the capability's graph source as the running state.
function compileGraphSource(rootScenarioId) {
  return { rootScenarioId,
    executionAuthorities: [{ owningScenarioId: rootScenarioId,
      operations: [{ kind: "invoke-port", portId: "compile-port" }] }],
    interfaceAuthority: { portBindings: [{ portId: "compile-port",
      platformCapabilityId: COMPILATION_PORT_ID, configuration: {} }] } };
}

function compileBundle(rootScenarioId) {
  return { authority: authorityResult([[{ scenario_id: rootScenarioId }]]),
    closure: authorityResult([[]]), mechanics: authorityResult([[]]),
    graphSource: compileGraphSource(rootScenarioId) };
}

function executionDeliveryResult() {
  return { recordsets: [
    [{ configuration: JSON.stringify({ capabilityId: RUN_DECLARED_GRAPH_ID,
      requestExpression: "request", resultExpression: "result" }), provider_id: "conformance-provider" }],
    [{ default_target: "conformance-target" }]],
    snapshotId: SNAPSHOT_ID, projectionDigest: PROJECTION_DIGEST, viewDefinitionDigest: VIEW_DEFINITION_DIGEST };
}

// The declared data-access ground for the boots that resolve authority through
// the kernel's plain read path. Each read is declared in the ground authority;
// the capability-authority read serves the fixture or the run-declared-graph
// declaration, and every read is coherent on one snapshot.
const GROUND_AUTHORITY = {
  reads: [
    { readId: "execution-delivery", sourceKind: "tsql", statement: "SELECT execution-delivery" },
    { readId: "capability-authority", sourceKind: "tsql", statement: "SELECT capability-authority" },
    { readId: "capability-closure", sourceKind: "tsql", statement: "SELECT capability-closure" },
    { readId: "mechanic-definitions", sourceKind: "tsql", statement: "SELECT mechanic-definitions" }
  ]
};
const GROUND_AUTHORITY_BYTES = Buffer.from(JSON.stringify(GROUND_AUTHORITY), "utf8");

function readQueryFor(fixture) {
  const sourcesByCapability = {
    [fixtureCapabilityId(fixture.sources)]: fixture.sources,
    [RUN_DECLARED_GRAPH_ID]: compileGraphSource(fixtureRootScenarioId(fixture.sources))
  };
  return async (statement, options = {}) => {
    if (statement === DATA_ACCESS_AUTHORITY_GROUND_READ) {
      return { recordsets: [[{ content_bytes: { base64: GROUND_AUTHORITY_BYTES.toString("base64") } }]] };
    }
    if (statement === "SELECT execution-delivery") return executionDeliveryResult();
    const sources = sourcesByCapability[options.input?.capabilityId];
    if (sources === undefined) throw new Error(`DATA_ACCESS_READ_NOT_DECLARED:${statement}`);
    if (statement === "SELECT capability-authority") {
      return authorityResult([[{ scenario_id: fixtureRootScenarioId(sources), graph_source: JSON.stringify(sources) }]]);
    }
    if (statement === "SELECT capability-closure" || statement === "SELECT mechanic-definitions") {
      return authorityResult([[]]);
    }
    throw new Error(`DATA_ACCESS_READ_NOT_DECLARED:${statement}`);
  };
}

const COMPILE_OPERATION = { object: "capability", verb: "compile", subject: true, execution: "invocation",
  input: "optional", inputType: true, stopWhen: { stateMember: "canonicalGraph" } };
const COMMAND_OPERATIONS = { operations: { compile: COMPILE_OPERATION }, defaultView: "meaning", defaultFormat: "text" };

function credentialVaultOf(host) {
  return { locatorBindings: host.bootConfiguration.credentialVaultLocatorBindings };
}

// The declared compile-only command: the operation row's stop returns the
// compiled circuit before any later operation runs. The authority read is
// injected; the compile port delegates to the real compilation provider.
function compileViaCommandCarrier(fixture, host, input) {
  return executeDatabaseCommand({
    deliveryType: "sfx-command-delivery.v1", operation: "capability compile",
    request: { object: "capability", verb: "compile", subject: fixtureCapabilityId(fixture.sources),
      ...(input === undefined ? {} : { input: structuredClone(input), inputType: "json" }) }
  }, {
    sdaRoot: REPOSITORY_ROOT,
    credentialVault: credentialVaultOf(host),
    commandOperations: COMMAND_OPERATIONS,
    cliInvocationContract: CLI_INVOCATION_CONTRACT,
    readQuery: readQueryFor(fixture),
    readAuthority: async selection => structuredClone(selection.capabilityId === RUN_DECLARED_GRAPH_ID
      ? compileBundle(fixture.sources.rootScenarioId) : fixtureBundle(fixture.sources)),
    resolveMechanic: async () => (configuration, state) => compileSemanticExecutionGraph(configuration, state)
  });
}

// The invocation boot's own ground: the real authority reader resolves the
// declared reads through the injected session query, and the compile port
// resolves through the per-language mechanic registry.
function compileViaInvocationBoot(fixture, host, input = {}) {
  return invokeDeclaredCapabilityInSession({
    request: { subject: fixtureCapabilityId(fixture.sources), input: structuredClone(input), inputType: "json" },
    sdaRoot: REPOSITORY_ROOT,
    credentialVault: credentialVaultOf(host),
    readQuery: readQueryFor(fixture),
    sessionEvidence: { sessionId: "canonical-graph-host-invariance" }
  });
}

function stringMembers(value) {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringMembers);
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(stringMembers);
  return [];
}

const valueAtPath = (source, dottedPath) => dottedPath.split(".").reduce((value, segment) => value?.[segment], source);

test("one declaration compiles to one canonical digest on every Node host", async () => {
  const digestOutcome = vectorOf("declared-locator-one-digest").outcome;
  const orderOutcome = vectorOf("entity-order-is-host-independent").outcome;
  for (const host of vector.hostEnvironments) {
    await withHostEnvironment(host.environment, async () => {
      const compiled = await compileSemanticExecutionGraph({}, structuredClone(hostLocatorFixture.sources));
      assert.equal(compiled.canonicalGraphDigest, digestOutcome.canonicalGraphDigest, `direct compile on ${host.hostId}`);
      assert.equal(compiled.canonicalGraph.cells.length, digestOutcome.cellCount, `cell count on ${host.hostId}`);
      assert.equal(compiled.canonicalGraph.edges.length, digestOutcome.edgeCount, `edge count on ${host.hostId}`);
      assert.equal(compiled.canonicalGraph.authority.authorityDigest, digestOutcome.authorityDigest,
        `authority digest on ${host.hostId}`);
      const normalized = normalizeGraph(compiled.canonicalGraph);
      assert.deepEqual(normalized.cells.map(cell => cell.cellId), orderOutcome.cellOrder, `cell order on ${host.hostId}`);
      assert.deepEqual(normalized.edges.map(edge => edge.edgeId), orderOutcome.edgeOrder, `edge order on ${host.hostId}`);
      for (const hostValue of Object.values(host.environment)) {
        assert.deepEqual(stringMembers(compiled.canonicalGraph).filter(member => member.includes(hostValue)), [],
          `host value '${hostValue}' must not enter the canonical graph on ${host.hostId}`);
      }
      const viaCarrier = await compileViaCommandCarrier(hostLocatorFixture, host);
      assert.equal(viaCarrier.outcome.result.canonicalGraphDigest, digestOutcome.canonicalGraphDigest,
        `declared compile-only command on ${host.hostId}`);
      const viaInvocation = await compileViaInvocationBoot(hostLocatorFixture, host);
      assert.equal(viaInvocation.outcome.result.canonicalGraphDigest, digestOutcome.canonicalGraphDigest,
        `invocation boot on ${host.hostId}`);
    });
  }
});

test("the canonical graph carries declared vault locators verbatim", async () => {
  const outcome = vectorOf("declared-locator-one-digest").outcome;
  const compiled = await compileSemanticExecutionGraph({}, structuredClone(hostLocatorFixture.sources));
  const cells = new Map(compiled.canonicalGraph.cells.map(cell => [cell.cellId, cell]));
  for (const cellId of outcome.declaredLocatorsPreserved.cellIds) {
    const configuration = valueAtPath(cells.get(cellId), outcome.declaredLocatorsPreserved.path);
    assert.equal(configuration.storeLocator, outcome.declaredLocatorsPreserved.storeLocator, cellId);
    assert.deepEqual(configuration.credentialAuthorities.map(authority => authority.storeLocator),
      outcome.declaredLocatorsPreserved["credentialAuthorities[].storeLocator"], cellId);
  }
});

test("declared string arrays sort ordinally on every host", async () => {
  const outcome = vectorOf("string-arrays-are-ordinal").outcome;
  const compiled = await compileSemanticExecutionGraph({}, structuredClone(stringOrderFixture.sources));
  assert.equal(compiled.canonicalGraphDigest, outcome.canonicalGraphDigest);
  assert.equal(compiled.canonicalGraph.cells.length, outcome.cellCount);
  assert.equal(compiled.canonicalGraph.edges.length, outcome.edgeCount);
  const variantCell = normalizeGraph(compiled.canonicalGraph).cells.find(cell => Array.isArray(cell.outcome?.variants));
  assert.deepEqual(variantCell.outcome.variants, outcome.variantOrder);
});

// U12 (authorityDigest hardening): the capability-shaped graph source is the
// compilation provider's duck-typed fast path, and the command carrier threads
// the invocation input through it as a sibling `input` member. The invocation
// input is execution input, never authority: both inputs must compile to one
// authorityDigest and one canonicalGraphDigest, through the provider directly
// and through both boots.
test("a capability-shaped source forgets the invocation input", async () => {
  const vectorCase = vectorOf("capability-shaped-source-forgets-the-invocation-input");
  const outcome = vectorCase.outcome;
  const host = vector.hostEnvironments.find(item => item.hostId === vectorCase.hosts[0]);
  await withHostEnvironment(host.environment, async () => {
    const compiledByInput = [];
    for (const input of vectorCase.invocationInputs) {
      const compiled = await compileSemanticExecutionGraph({}, { ...structuredClone(capabilityShapedFixture.sources), input });
      assert.deepEqual(compiled.input, input, "the invocation input still threads through the compile result");
      compiledByInput.push({ authorityDigest: compiled.canonicalGraph.authority.authorityDigest,
        canonicalGraphDigest: compiled.canonicalGraphDigest });
    }
    assert.deepEqual(compiledByInput, vectorCase.invocationInputs.map(() => ({
      authorityDigest: outcome.authorityDigest, canonicalGraphDigest: outcome.canonicalGraphDigest })));
    assert.equal(compiledByInput.length, 2);

    for (const input of vectorCase.invocationInputs) {
      const viaCarrier = await compileViaCommandCarrier(capabilityShapedFixture, host, input);
      assert.equal(viaCarrier.outcome.result.canonicalGraphDigest, outcome.canonicalGraphDigest,
        `declared compile-only command with ${JSON.stringify(input)}`);
      const viaInvocation = await compileViaInvocationBoot(capabilityShapedFixture, host, input);
      assert.equal(viaInvocation.outcome.result.canonicalGraphDigest, outcome.canonicalGraphDigest,
        `invocation boot with ${JSON.stringify(input)}`);
    }
  });
});

// U13b (compile-only must not admit invocation input): the U13 binding and
// admission gate execution, never compilation. A declared input contract that
// refuses an empty or wrong-shaped document still compiles the same circuit
// through the declared compile-only stop, because the compiled graph and its
// digest are a function of the declared sources, never the invocation input
// (U12). The invocation boot (execution) still binds a valid document and still
// refuses the wrong-shaped one through the same declared contract (U13).
const INPUT_CONTRACT = "hello-world-request.v1";
const INPUT_MAPPING = { type: "text", contract: INPUT_CONTRACT, path: "payload.name" };
const INPUT_SCHEMA = {
  $id: `https://schemas.example/${INPUT_CONTRACT}.schema.json`,
  type: "object",
  required: ["contractId", "payload"],
  additionalProperties: false,
  properties: {
    contractId: { const: INPUT_CONTRACT },
    payload: {
      type: "object", required: ["name"], additionalProperties: false,
      properties: { name: { type: "string", minLength: 1 } }
    }
  }
};

function inputContractFixture() {
  const sources = structuredClone(capabilityShapedFixture.sources);
  sources.interfaceAuthority.interfaces = [
    { interfaceId: "hello-cli", kind: "cli", configuration: { input: INPUT_MAPPING } }
  ];
  sources.contractAuthorities = { contracts: { [INPUT_CONTRACT]: {
    schemaRef: `https://schemas.example/${INPUT_CONTRACT}.schema.json`,
    schemaId: `https://schemas.example/${INPUT_CONTRACT}.schema.json`,
    schema: INPUT_SCHEMA
  } } };
  return { ...capabilityShapedFixture, sources };
}

test("a compiled for-each operation carries the kernel-native authority", async () => {
  const fixture = readJson("conformance/execution-graph/fixtures/graph-compilation.sources.json");
  const compiled = await compileSemanticExecutionGraph({}, structuredClone(fixture.sources));
  assert.equal(compiled.canonicalGraphDigest, fixture.expectedGraphDigest);
  const fold = compiled.canonicalGraph.cells.find(cell => cell.cellId === "cell:mechanic:root.fold");
  assert.equal(fold.execution.authorityId, "operation:for-each");
  const foldSlot = compiled.canonicalGraph.requiredProviderSlots.find(slot => slot.cellId === "cell:mechanic:root.fold");
  assert.equal(foldSlot.mechanicId, "sda-memory-scenario-loader.v1");
});

test("a declared compile-only stop does not admit the invocation input", async () => {
  const host = vector.hostEnvironments.find(item => item.hostId === "alpha");
  const fixture = inputContractFixture();
  await withHostEnvironment(host.environment, async () => {
    const reference = await compileViaCommandCarrier(fixture, host);
    for (const input of [{}, { nome: "Sidney" }]) {
      const compiled = await compileViaCommandCarrier(fixture, host, input);
      assert.equal(compiled.outcome.result.canonicalGraphDigest, reference.outcome.result.canonicalGraphDigest,
        `declared compile-only command with ${JSON.stringify(input)}`);
    }
    await assert.rejects(() => compileViaInvocationBoot(fixture, host, { nome: "Sidney" }),
      error => /CAPABILITY_INPUT_JSON_REJECTED/.test(error.message),
      "the execution path still refuses the wrong-shaped document");
    const bound = await compileViaInvocationBoot(fixture, host, { name: "Sidney" });
    assert.equal(bound.outcome.result.canonicalGraphDigest, reference.outcome.result.canonicalGraphDigest,
      "the execution path still binds the valid document");
  });
});
