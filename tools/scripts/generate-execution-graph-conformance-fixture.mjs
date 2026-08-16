import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GraphTokenScheduler,
  canonicalGraphDigest,
  createPlanV3,
  resolveRealizationOverlay,
  sha256
} from "../../artifacts/tools/dist/execution-graph/index.js";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const authorityDigest = sha256({ authorityId: "cross-target-selection.v1" });
const cell = (cellId, variants, terminal = false) => ({
  cellId,
  semanticAddress: `cross-target-selection/${cellId}`,
  altitude: "mechanic",
  parentCellId: null,
  input: { portId: `${cellId}:input`, contractId: "cross-target-value.v1" },
  execution: {
    kind: "mechanic",
    authorityId: `authority:${cellId}`,
    authorityDigest,
    protocolRef: "cell-execution-protocol.v1",
    providerSlotId: `slot:${cellId}`
  },
  outcome: { portId: `${cellId}:outcome`, contractId: "cross-target-value.v1", variants },
  sourcePointers: [`cross-target-selection.plan.v3.json#/${cellId}`],
  sourceAuthorityDigests: [authorityDigest],
  ...(terminal ? { terminal: true } : {})
});
const choose = cell("cell:choose", ["LEFT", "RIGHT"]);
const left = cell("cell:left", ["SUCCESS"], true);
const right = cell("cell:right", ["SUCCESS"], true);
const edge = (edgeId, variant, target) => ({
  edgeId,
  kind: "selection",
  from: { cellId: choose.cellId, portId: choose.outcome.portId },
  to: { cellId: target.cellId, portId: target.input.portId },
  selectsVariant: variant,
  edgeContractId: "cross-target-value.v1",
  groupId: "group:choice",
  authorityDigest,
  sourcePointers: [`cross-target-selection.plan.v3.json#/edges/${edgeId}`]
});
const leftEdge = edge("edge:left", "LEFT", left);
const rightEdge = edge("edge:right", "RIGHT", right);
const graph = {
  graphType: "sda-semantic-execution-graph.v1",
  graphId: "graph:cross-target-selection",
  graphVersion: "1.0.0",
  rootCellId: choose.cellId,
  authority: { capabilityId: "cross-target-selection", authorityDigest, sourceRefs: ["cross-target-selection.plan.v3.json"] },
  cells: [choose, left, right],
  edges: [leftEdge, rightEdge],
  decompositions: [],
  edgeGroups: [{
    groupId: "group:choice",
    kind: "selection",
    edgeIds: [leftEdge.edgeId, rightEdge.edgeId],
    policy: "exactly-one",
    exhaustive: true,
    exclusive: true
  }],
  recurrenceAuthorities: [],
  requiredProviderSlots: [choose, left, right].map((item) => ({
    slotId: item.execution.providerSlotId,
    cellId: item.cellId,
    mechanicId: item.cellId,
    profileConstraints: ["deterministic", "target-neutral"]
  }))
};
const profiles = [choose, left, right].map((item) => ({
  profileId: `portable:${item.cellId}`,
  profileDigest: sha256({ profileId: `portable:${item.cellId}` }),
  targetId: "portable",
  mechanicIds: [item.cellId],
  implementationRef: "target-native-cross-target-fixture-provider"
}));
const overlay = resolveRealizationOverlay(graph, "portable", profiles);
const plan = createPlanV3(graph, overlay, Object.fromEntries(graph.cells.map((item) => [item.cellId, item.sourcePointers])));
const providers = {
  "portable:cell:choose": (input) => ({ outcomeValue: input, outcomeVariant: input.route }),
  "portable:cell:left": (input) => ({ outcomeValue: { selected: "LEFT", requestId: input.requestId } }),
  "portable:cell:right": (input) => ({ outcomeValue: { selected: "RIGHT", requestId: input.requestId } })
};
const input = { requestId: "cross-target-1", route: "LEFT" };
const observed = await new GraphTokenScheduler(graph, overlay, {
  providers,
  rootExecutionId: "cross-target-selection.execution"
}).execute(input);
const fixture = {
  fixtureType: "sda-execution-graph-cross-target-fixture.v1",
  fixtureId: "cross-target-selection.v1",
  canonicalGraphDigest: canonicalGraphDigest(graph),
  plan,
  input,
  rootExecutionId: "cross-target-selection.execution",
  expected: {
    disposition: observed.disposition,
    outcome: observed.outcome,
    selectedCellIds: observed.cellTestimony.map((item) => item.cellId),
    selectedEdgeIds: observed.edgeTestimony.map((item) => item.edgeId),
    observedPathDigest: observed.observedPathDigest
  }
};
const output = path.join(repositoryRoot, "conformance/execution-graph/fixtures/cross-target-selection.plan.v3.json");
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, `${JSON.stringify(fixture, null, 2)}\n`, "utf8");
