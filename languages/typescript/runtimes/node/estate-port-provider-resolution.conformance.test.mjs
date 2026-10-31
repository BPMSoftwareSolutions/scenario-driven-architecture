import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { resolveSchedulerProviders } from "../../src/kernel/bootstrap/mechanic-registry.mjs";
import { executeSemanticExecutionGraph } from "./semantic-execution-graph-execution-provider.mjs";
import { canonicalGraphDigest } from "./semantic-execution-graph/normalizer.js";

// Reproduces the platform's Node acceptance refusal
// PROVIDER_AUTHORITY_DUPLICATE:sda-semantic-value-graph-provider.v1 (sfx-platform run
// 40389682851). The base providers are the Node registry's scheduler providers, resolved the way
// the production carrier resolves them (declared-operation-carrier: resolveSchedulerProviders).
// The declared entries are the estate's run-declared-graph-execute providers verbatim: its first
// entry re-declares a kernel scheduler profile as a module entry with no language, and its
// npm-semver entry is the capability's node provider.

const rootPath = fileURLToPath(new URL("../../../../", import.meta.url));

const estateKernelEntry = {
  providerProfileId: "sda-semantic-value-graph-provider.v1",
  module: "languages/typescript/runtimes/node/semantic-execution-graph-mechanic-provider.mjs",
  export: "createMechanicProvider",
  factory: true
};

const estateNpmSemverEntry = {
  providerProfileId: "npm-semver",
  language: "node",
  module: "semver",
  export: "satisfies",
  factory: true,
  effectClassification: "pure",
  operations: [{
    operationId: "satisfies",
    parameters: [
      { name: "version", source: "input", path: "version" },
      { name: "range", source: "input", path: "range" }
    ],
    result: { from: "value" },
    program: [{
      bind: "value",
      invocation: "satisfies",
      arguments: [
        { op: "path", from: "scope", path: "version" },
        { op: "path", from: "scope", path: "range" }
      ]
    }]
  }],
  sourceProviderDefinitionDigest: "sha256:9567765aa96a9b4e63655a5addba5c127b952f86f263bf9d90fe697d5fe91986"
};

function versionSatisfiesRangePlan() {
  const digest = `sha256:${"a".repeat(64)}`;
  const graph = {
    graphType: "sda-semantic-execution-graph.v1",
    graphId: "graph:estate-port-provider-resolution",
    graphVersion: "1.0.0",
    rootCellId: "cell:provider",
    authority: { capabilityId: "version-satisfies-range", authorityDigest: digest, sourceRefs: ["fixture.json"] },
    cells: [{
      cellId: "cell:provider",
      semanticAddress: "fixture/cell:provider",
      altitude: "provider",
      parentCellId: null,
      input: { portId: "cell:provider:input", contractId: "version-range-satisfaction-request.v1" },
      execution: {
        kind: "invoke-port",
        authorityId: "operation:semver-satisfies-port.v1",
        authorityDigest: digest,
        protocolRef: "cell-execution-protocol.v1",
        providerSlotId: "slot:cell:provider",
        configuration: {
          kind: "invoke-port",
          portId: "version-satisfies-range-test",
          binding: { platformCapabilityId: "semver-satisfies-port.v1", configuration: {} }
        }
      },
      outcome: { portId: "cell:provider:outcome", contractId: "version-range-satisfaction.v1", variants: ["SUCCESS"] },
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
      overlayId: "overlay:estate-port-provider-resolution",
      graphId: "graph:estate-port-provider-resolution",
      canonicalGraphDigest: canonicalDigest,
      targetId: "node",
      providerBindings: [{
        slotId: "slot:cell:provider",
        cellId: "cell:provider",
        mechanicId: "semver-satisfies-port.v1",
        providerProfileId: "npm-semver",
        providerProfileDigest: "sha256:3dfa05bf391b05c61b7f6f22772aea7833774a5295b8b3cb37172dd0a753ea78",
        implementationRef: "sidefx:dependencies/npm-semver"
      }],
      physicalCells: [],
      physicalEdges: []
    }
  };
}

async function invoke(declaredProviders, version, range) {
  const schedulerProviders = await resolveSchedulerProviders(rootPath, {});
  return executeSemanticExecutionGraph(
    { rootExecutionId: "estate-port-provider-resolution.execution", providers: declaredProviders },
    { plan: versionSatisfiesRangePlan(), input: { version, range } },
    { sdaRoot: rootPath, providers: schedulerProviders });
}

// The estate's providers after its fix (sfx-embody plan 331 removed the three re-declared registry profiles), read
// through the API into the fixture.
const fixedEstateProviders = JSON.parse(readFileSync(
  new URL("./fixtures/estate-run-declared-graph-providers.json", import.meta.url), "utf8")).providers;

test("the node runtime runs the estate's declared graph port providers for version-satisfies-range", async () => {
  const satisfied = await invoke(fixedEstateProviders, "1.2.3", "^1.0.0");
  assert.equal(satisfied.disposition, "completed");
  assert.equal(satisfied.outcome, true);

  const unsatisfied = await invoke(fixedEstateProviders, "2.0.0", "^1.0.0");
  assert.equal(unsatisfied.disposition, "completed");
  assert.equal(unsatisfied.outcome, false);
});

test("the estate rows before the fix reproduce the acceptance refusal", async () => {
  await assert.rejects(
    () => invoke([estateKernelEntry, estateNpmSemverEntry], "1.2.3", "^1.0.0"),
    /PROVIDER_AUTHORITY_DUPLICATE:sda-semantic-value-graph-provider\.v1/);
});
