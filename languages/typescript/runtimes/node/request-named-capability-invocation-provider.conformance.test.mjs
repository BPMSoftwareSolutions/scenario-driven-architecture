import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createRequestNamedCapabilityInvocationProvider,
  invokeRequestNamedCapability,
  scenarioOutput
} from "./request-named-capability-invocation-provider.mjs";
import { resolveSchedulerProviders } from "../../src/kernel/bootstrap/mechanic-registry.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const corpus = JSON.parse(fs.readFileSync(path.join(repositoryRoot,
  "conformance/corpus/request-named-capability-invocation/request-named-invocation.v1.json"), "utf8"));
const observationCorpus = JSON.parse(fs.readFileSync(path.join(repositoryRoot,
  "conformance/corpus/nested-capability-observation/nested-invocation.v1.json"), "utf8"));

function nestedChildBundle(calls) {
  return {
    sdaRoot: repositoryRoot,
    readAuthority: async selection => {
      calls.push(selection);
      return {
        authority: { recordsets: [[{ scenario_id: "child" }]] },
        graphSource: {
          executionAuthorities: [{ owningScenarioId: "child", operations: [] }],
          interfaceAuthority: { portBindings: [] }
        },
        closure: { recordsets: [[]] }
      };
    }
  };
}

test("the shared corpus declares the vector families and counts", () => {
  const families = new Map();
  for (const vector of corpus.vectors) families.set(vector.family, (families.get(vector.family) ?? 0) + 1);
  assert.equal(corpus.counts.total, corpus.vectors.length);
  for (const [family, count] of Object.entries(corpus.counts)) {
    if (family === "total") continue;
    assert.equal(families.get(family), count, family);
  }
});

for (const vector of corpus.vectors) {
  test(`request-named invocation corpus vector ${vector.vectorId}`, async () => {
    switch (vector.family) {
      case "refuse":
        await assert.rejects(
          () => invokeRequestNamedCapability(vector.configuration, vector.input,
            { invocationChain: vector.invocationChain }),
          error => error.message === vector.expectedCode,
          `${vector.vectorId}: expected ${vector.expectedCode}`);
        return;
      case "scenario-output":
        assert.deepEqual(scenarioOutput(vector.outcome), vector.expectedOutput, vector.vectorId);
        return;
      default:
        throw new Error(`unknown corpus family '${vector.family}'`);
    }
  });
}

test("the direct port entry returns the declared envelope through the declared-operations route", async () => {
  const calls = [];
  const carrier = { capabilityId: "child", input: { greeting: "hello" }, inputType: "json", namespace: "ns", scenario: "sc" };
  const envelope = await invokeRequestNamedCapability(corpus.configuration, carrier, nestedChildBundle(calls));
  assert.deepEqual(envelope, {
    capabilityId: "child",
    disposition: "terminated",
    result: { greeting: "hello" }
  });
  assert.deepEqual(calls, [{ capabilityId: "child", namespaceId: "ns", scenarioId: "sc" }]);
});

test("the direct port entry binds the envelope at the declared dotted paths", async () => {
  const calls = [];
  const configuration = {
    ...corpus.configuration,
    capabilityIdPath: "envelope.capabilityId",
    resultPath: "envelope.result"
  };
  const envelope = await invokeRequestNamedCapability(configuration,
    { envelope: { capabilityId: "child" }, input: { greeting: "hello" } }, nestedChildBundle(calls));
  assert.deepEqual(envelope, { envelope: { capabilityId: "child", result: { greeting: "hello" } }, disposition: "terminated" });
});

test("the scheduler factory returns the outcome-value shape and does not mutate the carrier", async () => {
  const calls = [];
  const provider = createRequestNamedCapabilityInvocationProvider(nestedChildBundle(calls));
  const carrier = { capabilityId: "child", input: { greeting: "hello" }, metadata: { correlationId: "kept" } };
  const frozen = structuredClone(carrier);
  const outcome = await provider(carrier, {
    configuration: { binding: { portId: "sda-cli-invoke-port", platformCapabilityId: "sda-node-consumer-runtime.v1", configuration: corpus.configuration } }
  });
  assert.deepEqual(outcome, {
    outcomeValue: { capabilityId: "child", disposition: "terminated", result: { greeting: "hello" } }
  });
  assert.deepEqual(carrier, frozen, "the provider must not mutate the carrier");
});

test("the inventory registry declares the request-named scheduler profiles and the direct event port", async () => {
  const registryPath = path.join(repositoryRoot,
    "kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json");
  const registry = JSON.parse(fs.readFileSync(registryPath, "utf8"));
  const expected = {
    providerModule: "request-named-capability-invocation-provider.mjs",
    providerExport: "createRequestNamedCapabilityInvocationProvider",
    factory: true
  };
  for (const profileId of ["node:provider:sda-node-consumer-runtime.v1", "csharp:provider:sda-node-consumer-runtime.v1"]) {
    const entry = (registry.schedulerProviders ?? []).find(candidate => candidate.providerProfileId === profileId);
    assert.ok(entry, `missing scheduler provider ${profileId}`);
    assert.deepEqual({
      providerModule: entry.providerModule,
      providerExport: entry.providerExport,
      factory: entry.factory
    }, expected, profileId);
  }
  const port = (registry.eventPorts ?? []).find(candidate => candidate.platformCapabilityId === "sda-node-consumer-runtime.v1");
  assert.ok(port, "missing sda-node-consumer-runtime.v1 event port");
  assert.deepEqual({
    kind: port.kind,
    providerModule: port.providerModule,
    providerExport: port.providerExport,
    invocation: port.invocation
  }, {
    kind: "direct",
    providerModule: "request-named-capability-invocation-provider.mjs",
    providerExport: "invokeRequestNamedCapability",
    invocation: "configuration"
  });
});

test("the registry resolves the request-named scheduler profile to an invocable provider", async () => {
  const providers = await resolveSchedulerProviders(repositoryRoot, {});
  assert.equal(typeof providers["node:provider:sda-node-consumer-runtime.v1"], "function");
  assert.equal(typeof providers["csharp:provider:sda-node-consumer-runtime.v1"], "function");
});

test("the nested admission publishes the declared child identity and mints its root", async () => {
  const vector = observationCorpus.vectors.find(item =>
    item.vectorId === "admission-carries-child-identity-and-parent-cell-linkage");
  const observed = [];
  const host = { ...nestedChildBundle([]), onObservation: event => observed.push(event) };
  const provider = createRequestNamedCapabilityInvocationProvider(host);
  await provider({
    capabilityId: vector.nested.capabilityId,
    namespace: vector.nested.namespaceId,
    scenario: vector.nested.scenarioId,
    input: { greeting: "hello" }
  }, {
    configuration: { binding: { configuration: corpus.configuration } },
    graphId: "graph:parent-capability",
    cellId: vector.invoking.cellId,
    cellExecutionId: vector.invoking.cellExecutionId,
    rootExecutionId: vector.invoking.rootExecutionId
  });
  assert.equal(observed.length, 1);
  const admission = observed[0];
  for (const member of observationCorpus.requiredAdmissionEventFields) {
    assert.ok(Object.prototype.hasOwnProperty.call(admission, member), member);
  }
  for (const member of ["observationType", "capabilityId", "namespaceId", "scenarioId",
    "rootExecutionId", "parentRootExecutionId", "invokingCellId", "invokingCellExecutionId"]) {
    assert.equal(admission[member], vector.expected[member], member);
  }
  assert.ok(typeof admission.observedAt === "string" && admission.observedAt.length > 0);
});

test("repeated invocations of one graph mint distinct child roots", async () => {
  const vector = observationCorpus.vectors.find(item =>
    item.vectorId === "repeated-invocations-mint-distinct-child-roots");
  const roots = [];
  for (const invoking of vector.invoking) {
    const observed = [];
    const host = { ...nestedChildBundle([]), onObservation: event => observed.push(event) };
    const provider = createRequestNamedCapabilityInvocationProvider(host);
    await provider({ capabilityId: vector.nested.capabilityId, input: {} }, {
      configuration: { binding: { configuration: corpus.configuration } },
      graphId: "graph:parent-capability",
      cellId: invoking.cellId,
      cellExecutionId: invoking.cellExecutionId,
      rootExecutionId: invoking.rootExecutionId
    });
    roots.push(observed[0].rootExecutionId);
  }
  assert.deepEqual(roots, vector.expectedRoots);
});
