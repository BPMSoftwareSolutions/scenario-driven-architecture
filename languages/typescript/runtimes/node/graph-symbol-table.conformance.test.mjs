import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { canonicalGraphDigest, executionGraphCapturedRecord, graphSymbolTable } from "@sda/semantic-execution-graph-resolver";
import { executeDatabaseCommand } from "../../src/kernel/bootstrap/command-carrier.mjs";
import { DATA_ACCESS_AUTHORITY_GROUND_READ } from "../../src/kernel/bootstrap/data-access.mjs";
import { compileSemanticExecutionGraph } from "./semantic-execution-graph-compilation-provider.mjs";

// The P0 vector (conformance/execution-graph/graph-symbol-table.v1.json): one
// pinned canonical graph yields one graph-local symbol table and one tableDigest
// on every host and for every invocation input. The vector drives this file
// entirely: every vector whose targets name node, and every refusal. The rule is
// kernel/schemas/graph-symbol-table.v1.schema.json#/$defs/derivation; this file
// only obtains the projections the vector declares and holds the Node resolver
// to the recorded values.
//
// Projections come from three declared sources: compiled (the declared
// compile-only command, driven exactly as the U3 host-invariance test drives it),
// corpus (the equity canonical graph, pin-checked, then the captured builder) and
// inline (inlineProjections). No database is read.

const TARGET = "node";
const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const readText = name => fs.readFileSync(path.join(REPOSITORY_ROOT, name), "utf8");
// The CLI invocation contract is declared authority; this conformance host reads
// the same admitted document the kernel resolves from its retained row.
const CLI_INVOCATION_CONTRACT = JSON.parse(readText("kernel/contracts/cli/cli-invocation-contract.v1.json"));
const readJson = name => JSON.parse(readText(name));
const vector = readJson("conformance/execution-graph/graph-symbol-table.v1.json");
const hostInvariance = readJson(vector.fixtureRefs.hostInvariance);
const valueAtPath = (source, dottedPath) => dottedPath.split(".").reduce((value, segment) => value?.[segment], source);
const TABLES = ["cells", "edges", "ports", "groups"];
const DIRECTIONS = ["input", "outcome"];

test("the vector reads its hosts from the U3 vector", () => {
  assert.ok(vector.hostEnvironmentsRef.startsWith(`${vector.fixtureRefs.hostInvariance}#/hostEnvironments`),
    vector.hostEnvironmentsRef);
  assert.ok(Array.isArray(hostInvariance.hostEnvironments) && hostInvariance.hostEnvironments.length > 0);
});

// ---- compiled: the U3 harness (canonical-graph-host-invariance.conformance.test.mjs) ----

const fixtureCapabilityId = sources => sources.capability?.capabilityId ?? sources.capabilityId;
const fixtureRootScenarioId = sources => sources.capability?.rootScenarioId ?? sources.rootScenarioId;

const SNAPSHOT_ID = "snapshot:graph-symbol-table";
const PROJECTION_DIGEST = `sha256:${"0".repeat(64)}`;
const VIEW_DEFINITION_DIGEST = `sha256:${"1".repeat(64)}`;
const COMPILATION_PORT_ID = "sda-semantic-execution-graph-compilation-port.v1";
const RUN_DECLARED_GRAPH_ID = "run-declared-graph";
const HOST_ENVIRONMENT_KEYS = ["USERPROFILE", "HOME", "LOCALAPPDATA", "APPDATA", "XDG_DATA_HOME", "LANG", "LC_ALL"];

// Host environments are applied sequentially and restored after each run; the
// tests in this file never overlap.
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

function fixtureBundle(sources) {
  return { authority: authorityResult([[{ scenario_id: fixtureRootScenarioId(sources), graph_source: JSON.stringify(sources) }]]),
    closure: authorityResult([[]]), mechanics: authorityResult([[]]), graphSource: structuredClone(sources) };
}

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
// compiled circuit, as the execution-graph-captured.v1 projection, before any
// later operation runs.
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

// ---- projection sources ----

// Each compiled run: one projection per host and invocation input, all derived
// under the vector's pin.
async function compiledProjections(source) {
  const fixture = readJson(vector.fixtureRefs[source.fixture]);
  const inputs = source.invocationInputs ?? [undefined];
  const runs = [];
  for (const hostId of source.hosts) {
    const host = hostInvariance.hostEnvironments.find(item => item.hostId === hostId);
    assert.ok(host, `host ${hostId} is declared in ${vector.fixtureRefs.hostInvariance}`);
    for (const input of inputs) {
      const compiled = await withHostEnvironment(host.environment, () => compileViaCommandCarrier(fixture, host, input));
      runs.push({ label: `${hostId}${input === undefined ? "" : ` with ${JSON.stringify(input)}`}`,
        projection: compiled.outcome.result });
    }
  }
  return runs;
}

const corpora = new Map();
function corpusOf(fixture) {
  if (!corpora.has(fixture)) {
    const bytes = fs.readFileSync(path.join(REPOSITORY_ROOT, vector.fixtureRefs[fixture]));
    corpora.set(fixture, JSON.parse(zlib.gunzipSync(bytes).toString("utf8")));
  }
  return corpora.get(fixture);
}

// The corpus carries the canonical graph, not the projection: its pin is checked
// against the recorded digest and against the recomputed canonical digest, then
// the captured builder builds the projection, the same step the boot performs.
function corpusProjection(source, expected) {
  const corpus = corpusOf(source.fixture);
  const pinned = valueAtPath(corpus, source.canonicalGraphDigestPath);
  assert.equal(pinned, expected.canonicalGraphDigest, `${source.canonicalGraphDigestPath} is the pin`);
  const graph = valueAtPath(corpus, source.graphPath);
  assert.equal(canonicalGraphDigest(graph), expected.canonicalGraphDigest, `${source.graphPath} recomputes to the pin`);
  return [{ label: source.fixture, projection: executionGraphCapturedRecord(graph, pinned) }];
}

async function projectionsOf(vectorCase) {
  const { source, expected } = vectorCase;
  if (source.kind === "compiled") return compiledProjections(source);
  if (source.kind === "corpus") return corpusProjection(source, expected);
  if (source.kind === "inline") {
    const projection = vector.inlineProjections[source.projectionRef];
    assert.ok(projection, `inlineProjections.${source.projectionRef}`);
    return [{ label: source.projectionRef, projection: structuredClone(projection) }];
  }
  throw new Error(`unknown source kind ${source.kind}`);
}

// The projection's arrival order per table, as #/$defs/derivation step 3 takes
// it: cells and edges as listed, ports cell by cell (input before outcome), and
// groups edge by edge where a link is present, a repeated link skipped.
function arrivalOrder(projection) {
  const groups = [];
  for (const edge of projection.edges) {
    if (edge.groupId !== undefined && edge.groupId !== null && !groups.includes(edge.groupId)) groups.push(edge.groupId);
  }
  return {
    cells: projection.cells.map(cell => cell.cellId),
    edges: projection.edges.map(edge => edge.edgeId),
    ports: projection.cells.flatMap(cell => DIRECTIONS.map(direction => cell.ports[direction].portId)),
    groups
  };
}

function assertDerivation(projection, expected, label) {
  const { table, tableDigest } = graphSymbolTable(projection, expected.canonicalGraphDigest);
  assert.equal(tableDigest, expected.tableDigest, `tableDigest on ${label}`);
  assert.equal(table.canonicalGraphDigest, expected.canonicalGraphDigest, `table pin on ${label}`);
  assert.deepEqual(Object.fromEntries(TABLES.map(name => [name, table[name].length])), expected.counts, `counts on ${label}`);
  if (expected.table !== undefined) assert.deepEqual(table, expected.table, `table on ${label}`);
  for (const item of expected.index ?? []) {
    assert.equal(table[item.table][item.index], item.identity, `${item.table}[${item.index}] on ${label}`);
  }
  for (const item of expected.ports ?? []) {
    assert.equal(table.cells[item.cellIndex], item.cellId, `cells[${item.cellIndex}] on ${label}`);
    assert.equal(table.ports[item.portIndex], item.portId, `ports[${item.portIndex}] on ${label}`);
    const cell = projection.cells.find(entry => entry.cellId === item.cellId);
    assert.equal(cell?.ports?.[item.direction]?.portId, item.portId, `${item.cellId} declares ${item.direction} on ${label}`);
  }
  for (const item of expected.groupLinks ?? []) {
    assert.equal(table.edges[item.edgeIndex], item.edgeId, `edges[${item.edgeIndex}] on ${label}`);
    assert.equal(table.groups[item.groupIndex], item.groupId, `groups[${item.groupIndex}] on ${label}`);
    const edge = projection.edges.find(entry => entry.edgeId === item.edgeId);
    assert.equal(edge?.groupId, item.groupId, `${item.edgeId} links ${item.groupId} on ${label}`);
  }
  if (expected.positionsDiffering !== undefined || expected.arrivalDifferences !== undefined) {
    const arrival = arrivalOrder(projection);
    if (expected.positionsDiffering !== undefined) {
      const differing = Object.fromEntries(TABLES.map(name => {
        assert.equal(arrival[name].length, table[name].length, `${name} arrival covers the table on ${label}`);
        return [name, arrival[name].filter((identity, position) => identity !== table[name][position]).length];
      }));
      assert.deepEqual(differing, expected.positionsDiffering, `positions differing on ${label}`);
    }
    for (const item of expected.arrivalDifferences ?? []) {
      assert.equal(arrival[item.table][item.arrivalIndex], item.identity, `${item.table} arrival[${item.arrivalIndex}] on ${label}`);
      assert.equal(table[item.table][item.tableIndex], item.identity, `${item.table}[${item.tableIndex}] on ${label}`);
    }
  }
  return tableDigest;
}

// ---- vectors ----

const positive = vector.vectors.filter(item => item.targets.includes(TARGET));
const refusals = vector.refusals.filter(item => item.targets.includes(TARGET));

test("the vector declares Node cases", () => {
  assert.ok(positive.length > 0);
  assert.ok(refusals.length > 0);
});

for (const vectorCase of positive) {
  test(`graph symbol table: ${vectorCase.vectorId}`, async () => {
    const runs = await projectionsOf(vectorCase);
    assert.ok(runs.length > 0);
    const digests = new Set(runs.map(run => assertDerivation(run.projection, vectorCase.expected, run.label)));
    // A compiled source gives exactly one tableDigest across its hosts and inputs.
    assert.deepEqual([...digests], [vectorCase.expected.tableDigest], `one tableDigest across ${runs.map(run => run.label).join(", ")}`);
    if (vectorCase.source.kind === "compiled") {
      const inputs = vectorCase.source.invocationInputs?.length ?? 1;
      assert.equal(runs.length, vectorCase.source.hosts.length * inputs);
    }
  });
}

for (const refusal of refusals) {
  test(`graph symbol table refuses: ${refusal.vectorId}`, () => {
    const projection = vector.inlineProjections[refusal.input.projectionRef];
    assert.ok(projection, `inlineProjections.${refusal.input.projectionRef}`);
    const pin = refusal.input.canonicalGraphDigest ?? null;
    assert.throws(() => graphSymbolTable(structuredClone(projection), pin), error => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, refusal.expected.message);
      assert.ok(error.message === refusal.expected.code || error.message.startsWith(`${refusal.expected.code}:`),
        `${error.message} is ${refusal.expected.code} or ${refusal.expected.code}:<detail>`);
      return true;
    });
  });
}
