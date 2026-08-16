import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPlanV3,
  normalizeGraph,
  resolveRealizationOverlay,
  sha256
} from "../../artifacts/tools/dist/execution-graph/index.js";

const sdaRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const harnessRoot = path.resolve(sdaRoot, "../agentic-harness");

function cell(pilotId, id, variants = ["SUCCESS"], terminal = false) {
  const cellId = `cell:${id}`;
  const authorityDigest = sha256({ pilotId, cellId, variants });
  return {
    cellId,
    semanticAddress: `${pilotId}/${id}`,
    altitude: "mechanic",
    parentCellId: null,
    input: { portId: `${cellId}:input`, contractId: `${pilotId}.carrier.v1` },
    execution: {
      kind: variants.length > 1 ? "junction" : "mechanic",
      authorityId: `authority:${pilotId}:${id}`,
      authorityDigest,
      protocolRef: "cell-execution-protocol.v1",
      providerSlotId: `slot:${cellId}`
    },
    outcome: { portId: `${cellId}:outcome`, contractId: `${pilotId}.carrier.v1`, variants },
    sourcePointers: [`semantic-execution-graph.authority.json#/${cellId}`],
    sourceAuthorityDigests: [authorityDigest],
    ...(terminal ? { terminal: true } : {})
  };
}

function route(pilotId, id, kind, from, to, options = {}) {
  return {
    edgeId: `edge:${id}`,
    kind,
    from: { cellId: from.cellId, portId: from.outcome.portId },
    to: { cellId: to.cellId, portId: kind === "return" ? to.outcome.portId : to.input.portId },
    edgeContractId: to.input.contractId,
    authorityDigest: sha256({ pilotId, id, kind, options }),
    sourcePointers: [`semantic-execution-graph.authority.json#/edges/${id}`],
    ...options
  };
}

function selection(pilotId, groupId, from, routes) {
  const edges = routes.map(([variant, target, suffix = variant.toLowerCase()]) => route(
    pilotId,
    `${groupId}:${suffix}`,
    "selection",
    from,
    target,
    { selectsVariant: variant, groupId: `group:${groupId}` }
  ));
  return {
    edges,
    group: {
      groupId: `group:${groupId}`,
      kind: "selection",
      edgeIds: edges.map((item) => item.edgeId),
      policy: "priority",
      exhaustive: true,
      exclusive: true
    }
  };
}

function graph(pilotId, root, cells, edges, edgeGroups, recurrenceAuthorities = []) {
  return normalizeGraph({
    graphType: "sda-semantic-execution-graph.v1",
    graphId: `graph:${pilotId}`,
    graphVersion: "1.0.0",
    rootCellId: root.cellId,
    authority: {
      capabilityId: pilotId,
      authorityDigest: sha256({ pilotId, topology: edges.map((item) => item.edgeId) }),
      sourceRefs: [
        "capability.authority.json",
        "execution-authorities.authority.json",
        "semantic-graph.authority.json",
        "semantic-transformation.authority.json"
      ]
    },
    cells,
    edges,
    decompositions: [],
    edgeGroups,
    recurrenceAuthorities,
    requiredProviderSlots: cells.map((item) => ({
      slotId: item.execution.providerSlotId,
      cellId: item.cellId,
      mechanicId: item.cellId,
      profileConstraints: ["deterministic", "profile-bound", "target-neutral"]
    }))
  });
}

function dispositionPilot() {
  const pilotId = "determine-sidefx-capability-authoring-disposition";
  const verify = cell(pilotId, "verify-input-bindings", ["BOUND", "UNBOUND"]);
  const reuse = cell(pilotId, "evaluate-reuse", ["AVAILABLE", "UNAVAILABLE"]);
  const reuseResult = cell(pilotId, "produce-reuse-existing");
  const compose = cell(pilotId, "evaluate-composition", ["AVAILABLE", "UNAVAILABLE"]);
  const composeResult = cell(pilotId, "produce-compose-existing");
  const profile = cell(pilotId, "evaluate-pattern-profile", ["AVAILABLE", "UNAVAILABLE"]);
  const profileResult = cell(pilotId, "produce-author-profile");
  const newIdentity = cell(pilotId, "evaluate-new-identity-justification", ["JUSTIFIED", "INCOMPLETE"]);
  const newResult = cell(pilotId, "produce-author-new");
  const heldIncomplete = cell(pilotId, "produce-held-incomplete-justification");
  const heldUnbound = cell(pilotId, "produce-held-unbound-inputs");
  const outcome = cell(pilotId, "construct-disposition-outcome");
  const digest = cell(pilotId, "digest-disposition-outcome", ["TERMINAL"], true);
  const cells = [verify, reuse, reuseResult, compose, composeResult, profile, profileResult, newIdentity, newResult, heldIncomplete, heldUnbound, outcome, digest];
  const selections = [
    selection(pilotId, "input-binding", verify, [["BOUND", reuse], ["UNBOUND", heldUnbound]]),
    selection(pilotId, "reuse", reuse, [["AVAILABLE", reuseResult], ["UNAVAILABLE", compose]]),
    selection(pilotId, "composition", compose, [["AVAILABLE", composeResult], ["UNAVAILABLE", profile]]),
    selection(pilotId, "profile", profile, [["AVAILABLE", profileResult], ["UNAVAILABLE", newIdentity]]),
    selection(pilotId, "new-identity", newIdentity, [["JUSTIFIED", newResult], ["INCOMPLETE", heldIncomplete]])
  ];
  const resultCells = [reuseResult, composeResult, profileResult, newResult, heldIncomplete, heldUnbound];
  const joins = resultCells.map((from) => route(pilotId, `outcome:${from.cellId}`, "join", from, outcome, {
    groupId: "group:outcome-construction",
    joinSlotId: from.cellId.replace("cell:", "")
  }));
  const edges = [...selections.flatMap((item) => item.edges), ...joins, route(pilotId, "outcome-to-digest", "sequence", outcome, digest)];
  const groups = [
    ...selections.map((item) => item.group),
    {
      groupId: "group:outcome-construction",
      kind: "join",
      edgeIds: joins.map((item) => item.edgeId),
      policy: "first-admitted",
      joinCellId: outcome.cellId,
      requiredSlotIds: []
    }
  ];
  return graph(pilotId, verify, cells, edges, groups);
}

function modelProtocolPilot() {
  const pilotId = "project-model-provider-protocol";
  const provider = cell(pilotId, "select-provider", ["OPENAI", "GEMINI", "UNSUPPORTED"]);
  const openai = cell(pilotId, "bind-openai-protocol");
  const gemini = cell(pilotId, "bind-gemini-protocol");
  const interaction = cell(pilotId, "select-interaction-mode", ["TEXT", "STRUCTURED", "UNSUPPORTED"]);
  const textMode = cell(pilotId, "project-text-request");
  const structuredMode = cell(pilotId, "project-structured-request");
  const response = cell(pilotId, "select-response-class", ["SUCCESS", "HTTP_FAILURE", "BLOCKING"]);
  const success = cell(pilotId, "normalize-success-testimony");
  const failure = cell(pilotId, "normalize-http-failure-testimony");
  const blocking = cell(pilotId, "normalize-blocking-testimony");
  const schema = cell(pilotId, "verify-schema-support", ["SUPPORTED", "UNSUPPORTED"]);
  const proof = cell(pilotId, "prove-protocol-conformance", ["PROVEN", "UNPROVEN"]);
  const rejected = cell(pilotId, "produce-unsupported-protocol-outcome");
  const result = cell(pilotId, "construct-protocol-projection-outcome", ["TERMINAL"], true);
  const cells = [provider, openai, gemini, interaction, textMode, structuredMode, response, success, failure, blocking, schema, proof, rejected, result];
  const selections = [
    selection(pilotId, "provider", provider, [["OPENAI", openai], ["GEMINI", gemini], ["UNSUPPORTED", rejected]]),
    selection(pilotId, "interaction", interaction, [["TEXT", textMode], ["STRUCTURED", structuredMode], ["UNSUPPORTED", rejected]]),
    selection(pilotId, "response", response, [["SUCCESS", success], ["HTTP_FAILURE", failure], ["BLOCKING", blocking]]),
    selection(pilotId, "schema", schema, [["SUPPORTED", proof], ["UNSUPPORTED", rejected]]),
    selection(pilotId, "proof", proof, [["PROVEN", result], ["UNPROVEN", rejected]])
  ];
  const sequences = [
    route(pilotId, "openai-to-interaction", "sequence", openai, interaction),
    route(pilotId, "gemini-to-interaction", "sequence", gemini, interaction),
    route(pilotId, "text-to-response", "sequence", textMode, response),
    route(pilotId, "structured-to-response", "sequence", structuredMode, response),
    route(pilotId, "success-to-schema", "sequence", success, schema),
    route(pilotId, "failure-to-schema", "sequence", failure, schema),
    route(pilotId, "blocking-to-schema", "sequence", blocking, schema),
    route(pilotId, "rejected-to-result", "sequence", rejected, result)
  ];
  return graph(pilotId, provider, cells, [...selections.flatMap((item) => item.edges), ...sequences], selections.map((item) => item.group));
}

function conveyorPilot() {
  const pilotId = "author-capability-scenario-conveyor";
  const initialize = cell(pilotId, "initialize-ledger");
  const select = cell(pilotId, "select-eligible-scenario", ["SELECTED", "NO_ELIGIBLE_UNIT", "BUDGET_EXHAUSTED", "CANCELLED"]);
  const construct = cell(pilotId, "construct-bounded-request");
  const obtain = cell(pilotId, "obtain-testimony", ["OBTAINED", "FAILED", "CANCELLED"]);
  const inspect = cell(pilotId, "inspect-testimony", ["CURATE", "RETRY", "SWITCH_MODEL", "HOLD", "STOP", "ADMIT", "STALE", "SCOPE_EXPANSION"]);
  const admit = cell(pilotId, "admit-fragment", ["REJECT_CONFLICT", "REJECT_ORDER", "INTEGRATE"]);
  const integrate = cell(pilotId, "integrate-fragment", ["WORK_REMAINS", "CLOSED"]);
  const assemble = cell(pilotId, "assemble-closed-capability");
  const handoff = cell(pilotId, "hand-off-for-projection", ["TERMINAL"], true);
  const held = cell(pilotId, "hold-conveyor", ["TERMINAL"], true);
  const stopped = cell(pilotId, "stop-conveyor", ["TERMINAL"], true);
  const rejected = cell(pilotId, "reject-fragment", ["TERMINAL"], true);
  const cells = [initialize, select, construct, obtain, inspect, admit, integrate, assemble, handoff, held, stopped, rejected];
  const selectRoutes = selection(pilotId, "selection", select, [
    ["SELECTED", construct], ["NO_ELIGIBLE_UNIT", held], ["BUDGET_EXHAUSTED", stopped], ["CANCELLED", stopped]
  ]);
  const obtainRoutes = selection(pilotId, "obtain", obtain, [["OBTAINED", inspect]]);
  const inspectRoutes = selection(pilotId, "inspection", inspect, [
    ["HOLD", held], ["STOP", stopped], ["ADMIT", admit], ["STALE", held], ["SCOPE_EXPANSION", rejected]
  ]);
  const admitRoutes = selection(pilotId, "admission", admit, [
    ["REJECT_CONFLICT", rejected], ["REJECT_ORDER", rejected], ["INTEGRATE", integrate]
  ]);
  const integrateRoutes = selection(pilotId, "integration", integrate, [["CLOSED", assemble]]);
  const recurrenceAuthorityId = "recurrence:scenario-conveyor";
  const recurrenceEdges = [
    ["curate", inspect, "CURATE"],
    ["retry", inspect, "RETRY"],
    ["switch-model", inspect, "SWITCH_MODEL"],
    ["work-remains", integrate, "WORK_REMAINS"]
  ].map(([id, from, variant]) => route(pilotId, `recur:${id}`, "recurrence", from, select, {
    selectsVariant: variant,
    groupId: "group:scenario-conveyor-recurrence",
    recurrenceAuthorityId
  }));
  const failureEdge = route(pilotId, "obtain-failure", "failure", obtain, held, { groupId: "group:obtain-failure" });
  const cancellationEdge = route(pilotId, "obtain-cancellation", "cancellation", obtain, stopped, { groupId: "group:obtain-cancellation" });
  const edges = [
    route(pilotId, "initialize-to-select", "sequence", initialize, select),
    ...selectRoutes.edges,
    route(pilotId, "construct-to-obtain", "sequence", construct, obtain),
    ...obtainRoutes.edges,
    failureEdge,
    cancellationEdge,
    ...inspectRoutes.edges,
    ...admitRoutes.edges,
    ...integrateRoutes.edges,
    ...recurrenceEdges,
    route(pilotId, "assemble-to-handoff", "sequence", assemble, handoff)
  ];
  const groups = [
    selectRoutes.group, obtainRoutes.group, inspectRoutes.group, admitRoutes.group, integrateRoutes.group,
    { groupId: "group:scenario-conveyor-recurrence", kind: "recurrence", edgeIds: recurrenceEdges.map((item) => item.edgeId), policy: "bounded" },
    { groupId: "group:obtain-failure", kind: "failure", edgeIds: [failureEdge.edgeId], policy: "first-match" },
    { groupId: "group:obtain-cancellation", kind: "cancellation", edgeIds: [cancellationEdge.edgeId], policy: "first-match" }
  ];
  const recurrenceAuthorities = [{
    recurrenceAuthorityId,
    continuationVariant: "WORK_REMAINS",
    stopVariant: "CLOSED",
    maximumIterations: 64,
    budgetContractId: "scenario-conveyor-budget.v1",
    cancellationPolicy: "route-cancelled",
    authorityDigest: sha256({ recurrenceAuthorityId, maximumIterations: 64 })
  }];
  return graph(pilotId, initialize, cells, edges, groups, recurrenceAuthorities);
}

function writePilot(graphAuthority) {
  const capabilityRoot = path.join(harnessRoot, "capabilities", graphAuthority.authority.capabilityId);
  const profiles = graphAuthority.requiredProviderSlots.map((slot) => ({
    profileId: `node:${slot.cellId}`,
    profileDigest: sha256({ targetId: "node", cellId: slot.cellId }),
    targetId: "node",
    mechanicIds: [slot.mechanicId],
    implementationRef: "../../../../scenario-driven-architecture/languages/typescript/runtimes/node/admitted-graph-platform.mjs"
  }));
  const overlay = resolveRealizationOverlay(graphAuthority, "node", profiles);
  const sourceMap = Object.fromEntries(graphAuthority.cells.map((item) => [item.cellId, item.sourcePointers]));
  const plan = createPlanV3(graphAuthority, overlay, sourceMap);
  const fixtureRef = path.join(capabilityRoot, "projected", "fixtures", "fixtures.json");
  const fixtureAuthorityDigest = fs.existsSync(fixtureRef)
    ? `sha256:${sha256(fs.readFileSync(fixtureRef, "utf8")).slice("sha256:".length)}` : null;
  const evidence = {
    evidenceType: "harness-execution-graph-pilot-conformance.v1",
    capabilityId: graphAuthority.authority.capabilityId,
    disposition: "ADMITTED",
    canonicalGraphDigest: plan.canonicalGraphDigest,
    realizedGraphDigest: plan.realizedGraphDigest,
    publicFixtureAuthorityRef: "projected/fixtures/fixtures.json",
    publicFixtureAuthorityDigest: fixtureAuthorityDigest,
    closures: ["graph-admission", "provider-slot-coverage", "public-outcome-preservation", "selected-path-testimony"]
  };
  const outputs = [
    [path.join(capabilityRoot, "semantic-execution-graph.authority.json"), graphAuthority],
    [path.join(capabilityRoot, "projected", "execution-plans", "consumer-execution-plan.node.v3.json"), plan],
    [path.join(capabilityRoot, "projected", "execution-graph-conformance.json"), evidence]
  ];
  for (const [output, value] of outputs) {
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  }
}

for (const pilot of [dispositionPilot(), modelProtocolPilot(), conveyorPilot()]) writePilot(pilot);
