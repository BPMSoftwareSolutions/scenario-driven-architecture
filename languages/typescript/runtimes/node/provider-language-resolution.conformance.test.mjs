import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { executeSemanticExecutionGraph } from "./semantic-execution-graph-execution-provider.mjs";
import { canonicalGraphDigest } from "./semantic-execution-graph/normalizer.js";

const rootPath = fileURLToPath(new URL("../../../../", import.meta.url));

function singleProviderPlan() {
  const digest = `sha256:${"a".repeat(64)}`;
  const graph = {
    graphType: "sda-semantic-execution-graph.v1",
    graphId: "graph:npm-provider-language",
    graphVersion: "1.0.0",
    rootCellId: "cell:provider",
    authority: { capabilityId: "version-satisfies-range", authorityDigest: digest, sourceRefs: ["fixture.json"] },
    cells: [{
      cellId: "cell:provider",
      semanticAddress: "fixture/cell:provider",
      altitude: "provider",
      parentCellId: null,
      input: { portId: "cell:provider:input", contractId: "version-satisfies-range-request.v1" },
      execution: {
        kind: "invoke-port",
        authorityId: "operation:semver-satisfies-port.v1",
        authorityDigest: digest,
        protocolRef: "cell-execution-protocol.v1",
        providerSlotId: "slot:cell:provider",
        configuration: {
          kind: "invoke-port",
          portId: "semver-satisfies",
          binding: { platformCapabilityId: "semver-satisfies-port.v1", configuration: {} }
        }
      },
      outcome: { portId: "cell:provider:outcome", contractId: "version-satisfies-range-result.v1", variants: ["SUCCESS"] },
      sourcePointers: ["fixture.json#/cell:provider"],
      sourceAuthorityDigests: [digest],
      terminal: true
    }],
    edges: [],
    decompositions: [],
    edgeGroups: [],
    recurrenceAuthorities: [],
    requiredProviderSlots: [{
      slotId: "slot:cell:provider",
      cellId: "cell:provider",
      mechanicId: "semver-satisfies-port.v1",
      profileConstraints: ["profile-bound"]
    }]
  };
  const canonicalDigest = canonicalGraphDigest(graph);
  return {
    executionEmbodimentPlanType: "consumer-execution-embodiment-plan.v3",
    target: "node",
    canonicalGraph: graph,
    canonicalGraphDigest: canonicalDigest,
    realizationOverlay: {
      overlayType: "execution-graph-realization-overlay.v1",
      overlayId: "overlay:npm-provider-language",
      graphId: "graph:npm-provider-language",
      canonicalGraphDigest: canonicalDigest,
      targetId: "node",
      providerBindings: [{
        slotId: "slot:cell:provider",
        cellId: "cell:provider",
        mechanicId: "semver-satisfies-port.v1",
        providerProfileId: "npm-semver",
        providerProfileDigest: `sha256:${"b".repeat(64)}`,
        implementationRef: "sidefx:dependencies/npm-semver"
      }],
      physicalCells: [],
      physicalEdges: []
    }
  };
}

const providerEntry = {
  providerProfileId: "npm-semver",
  language: "node",
  module: "semver",
  export: "satisfies",
  factory: true,
  operations: [{
    operationId: "satisfies",
    parameters: [
      { name: "version", source: "input", path: "version" },
      { name: "range", source: "input", path: "range" }
    ],
    program: [{
      bind: "value",
      invocation: "satisfies",
      arguments: [
        { op: "path", from: "scope", path: "version" },
        { op: "path", from: "scope", path: "range" }
      ]
    }],
    result: { from: "value" }
  }]
};

async function invoke(version, range) {
  return executeSemanticExecutionGraph(
    { rootExecutionId: "npm-provider-language.execution", providers: [providerEntry] },
    { plan: singleProviderPlan(), input: { version, range } },
    { sdaRoot: rootPath });
}

test("the node runtime resolves the declared npm semver package", async () => {
  const satisfied = await invoke("1.2.3", "^1.0.0");
  assert.equal(satisfied.disposition, "completed");
  assert.equal(satisfied.outcome, true);

  const unsatisfied = await invoke("2.0.0", "^1.0.0");
  assert.equal(unsatisfied.disposition, "completed");
  assert.equal(unsatisfied.outcome, false);
});
