"use strict";

const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");

const REPOSITORY_ROOT = path.resolve(__dirname, "../../..");

async function load(relativePath) {
  return import(pathToFileURL(path.join(REPOSITORY_ROOT, ...relativePath.split("/"))).href);
}

// Kernel-native composition has no provider module: the scheduler decomposes
// `invoke-scenario` into the invoked scenario and the consumer platform
// executes composed `invoke-binding-v1/v2` ports. The full-mechanics registry
// must still resolve them, to the same compatibility profile the registry-free
// default projection emits, so a composed capability's plan is identical with
// and without the registry.
test("the full-mechanics registry resolves kernel-native composition to the compatibility profile", async () => {
  const { MechanicRegistry } = await load("artifacts/tools/dist/consumer-projection/projection/mechanic-registry.js");
  const { sha256 } = await load("languages/typescript/runtimes/node/semantic-execution-graph/canonical-json.js");
  const registry = MechanicRegistry.load(REPOSITORY_ROOT, "node");
  const graph = {
    cells: [
      { cellId: "cell:mechanic:compose.0", execution: { configuration: { kind: "invoke-scenario", scenarioId: "child" } } },
      { cellId: "cell:mechanic:bind.0", execution: { configuration: { kind: "invoke-port", portId: "composed-port" } } }
    ],
    requiredProviderSlots: [
      { slotId: "slot:compose", cellId: "cell:mechanic:compose.0", mechanicId: "invoke-scenario" },
      { slotId: "slot:bind", cellId: "cell:mechanic:bind.0", mechanicId: "sda-projected-capability-invocation-port.v2" }
    ]
  };
  const profiles = registry.providerProfiles(graph);
  const byId = new Map(profiles.map((profile) => [profile.profileId, profile]));
  const scenarioProfile = byId.get("node:provider:invoke-scenario");
  assert.deepEqual(scenarioProfile, {
    profileId: "node:provider:invoke-scenario",
    targetId: "node",
    mechanicIds: ["invoke-scenario"],
    implementationRef: "graph-v1-compatibility-provider"
  });
  assert.equal(sha256(scenarioProfile), "sha256:9eb163ab5fc89d9fcd115aa4b9c811a9087c02d11d34c2475b5ba6226cb5e752");
  assert.deepEqual(byId.get("node:provider:sda-projected-capability-invocation-port.v2"), {
    profileId: "node:provider:sda-projected-capability-invocation-port.v2",
    targetId: "node",
    mechanicIds: ["sda-projected-capability-invocation-port.v2"],
    implementationRef: "graph-v1-compatibility-provider"
  });
});
