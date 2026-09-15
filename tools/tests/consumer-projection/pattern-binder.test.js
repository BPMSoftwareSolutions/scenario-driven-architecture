"use strict";

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const { AjvSchemaAdmission } = require("../../../artifacts/tools/dist/adapters/contracts/ajv-schema-admission.cjs");

const REPO_ROOT = path.resolve(__dirname, "../../..");
const DIST_ROOT = path.join(REPO_ROOT, "artifacts", "tools", "dist");
const KERNEL_SCHEMAS = path.join(REPO_ROOT, "kernel", "schemas");
const D = `sha256:${"a".repeat(64)}`;

async function loadBinder() {
  return import(pathToFileURL(path.join(DIST_ROOT, "consumer-projection", "projection", "pattern-binder.js")).href);
}

function cell(id, options = {}) {
  const slot = options.slot === false ? undefined : (options.slot ?? `slot:${id}`);
  return {
    cellId: id,
    semanticAddress: `fixture/${id}`,
    altitude: options.altitude ?? "mechanic",
    parentCellId: options.parentCellId ?? null,
    input: {
      portId: `${id}:input`,
      contractId: options.inputContract ?? (options.altitude === "scenario" ? "request.v1" : "semantic-value.v1")
    },
    execution: {
      kind: options.kind ?? (options.altitude === "physical" ? "physical" : "mechanic"),
      authorityId: options.authorityId ?? `authority:${id}`,
      authorityDigest: D,
      protocolRef: "cell-execution-protocol.v1",
      ...(slot ? { providerSlotId: slot } : {}),
      ...(options.configuration ? { configuration: options.configuration } : {}),
      ...(options.mechanicId ? { mechanicId: options.mechanicId } : {})
    },
    outcome: {
      portId: `${id}:outcome`,
      contractId: options.outcomeContract ?? "semantic-value.v1",
      variants: options.variants ?? ["SUCCESS"]
    },
    sourcePointers: [`fixture.json#/${id}`],
    sourceAuthorityDigests: [D],
    ...(options.terminal ? { terminal: true } : {})
  };
}

function edge(id, kind, from, to, options = {}) {
  return {
    edgeId: id,
    kind,
    from: { cellId: from.cellId, portId: from.outcome.portId },
    to: { cellId: to.cellId, portId: kind === "return" ? to.outcome.portId : to.input.portId },
    edgeContractId: options.edgeContractId ?? to.input.contractId,
    authorityDigest: D,
    sourcePointers: [`fixture.json#/edges/${id}`],
    ...options
  };
}

function graph(id, root, cells, edges, options = {}) {
  return {
    graphType: "sda-semantic-execution-graph.v1",
    graphId: `graph:${id}`,
    graphVersion: "1.0.0",
    rootCellId: root.cellId,
    authority: { capabilityId: id, authorityDigest: D, sourceRefs: ["fixture.json"] },
    cells,
    edges,
    decompositions: options.decompositions ?? [],
    edgeGroups: options.edgeGroups ?? [],
    recurrenceAuthorities: options.recurrenceAuthorities ?? [],
    requiredProviderSlots: options.slots ?? cells
      .filter((item) => item.execution.providerSlotId)
      .map((item) => ({
        slotId: item.execution.providerSlotId,
        cellId: item.cellId,
        mechanicId: item.execution.mechanicId ?? "literal",
        profileConstraints: ["deterministic"]
      }))
  };
}

function scenarioRoot() {
  return cell("cell:scenario:root", {
    altitude: "scenario",
    slot: false,
    inputContract: "request.v1",
    outcomeContract: "result.v1",
    variants: ["TERMINAL"],
    terminal: true
  });
}

function minimalGraph() {
  const root = scenarioRoot();
  const first = cell("cell:mechanic:first", { parentCellId: root.cellId });
  const second = cell("cell:mechanic:second", { parentCellId: root.cellId });
  return graph("minimal", root, [root, first, second], [
    edge("edge:sequence:minimal:1", "sequence", first, second)
  ], {
    decompositions: [{
      parentCellId: root.cellId,
      entryCellIds: [first.cellId],
      exitCellIds: [second.cellId],
      returnBindingAuthorityId: "binding:return:minimal"
    }]
  });
}

function patternGraph() {
  const root = scenarioRoot();
  const parent = (id, options = {}) => cell(id, { parentCellId: root.cellId, ...options });
  const op1 = parent("cell:mechanic:op1");
  const op2 = parent("cell:mechanic:op2");
  const left = parent("cell:mechanic:capture.left");
  const right = parent("cell:mechanic:capture.right");
  const fanout = parent("cell:mechanic:fanout");
  const fanA = parent("cell:mechanic:fan.a");
  const fanB = parent("cell:mechanic:fan.b");
  const legA = parent("cell:mechanic:leg.a");
  const legB = parent("cell:mechanic:leg.b");
  const joinCell = parent("cell:mechanic:join");
  const loop = parent("cell:mechanic:loop");
  const transform = parent("cell:mechanic:transform", {
    authorityId: "operation:sda-authority-transformation-port.v1"
  });
  const fragment = cell("cell:mechanic:transform:expression.fields.value", { parentCellId: transform.cellId });
  const fold = parent("cell:mechanic:fold", {
    slot: false,
    authorityId: "operation:for-each",
    configuration: {
      kind: "for-each",
      collectionContractId: "cases.v1",
      collectionValuePath: "/cases",
      elementContractId: "case.v1",
      bodyCapabilityId: "literal",
      bodyProviderSlotId: "slot:fold:body",
      maximumIterations: 64
    }
  });
  const sequenceEdge = edge("edge:sequence:full:1", "sequence", op1, op2);
  const selectionLeft = edge("edge:selection:left", "selection", op2, left, { selectsVariant: "TRUE", groupId: "group:pick" });
  const selectionRight = edge("edge:selection:right", "selection", op2, right, { selectsVariant: "FALSE", groupId: "group:pick" });
  const broadcastA = edge("edge:broadcast:a", "broadcast", fanout, fanA, { groupId: "group:fanout" });
  const broadcastB = edge("edge:broadcast:b", "broadcast", fanout, fanB, { groupId: "group:fanout" });
  const joinA = edge("edge:join:a", "join", legA, joinCell, { groupId: "group:join", joinSlotId: "a" });
  const joinB = edge("edge:join:b", "join", legB, joinCell, { groupId: "group:join", joinSlotId: "b" });
  const recurrenceEdge = edge("edge:recurrence:loop", "recurrence", loop, loop, {
    selectsVariant: "CONTINUE", groupId: "group:loop", recurrenceAuthorityId: "recurrence:loop"
  });
  return graph("full", root, [
    root, op1, op2, left, right, fanout, fanA, fanB, legA, legB, joinCell, loop, transform, fragment, fold
  ], [
    sequenceEdge, selectionLeft, selectionRight, broadcastA, broadcastB, joinA, joinB, recurrenceEdge,
    edge("edge:return:transform", "return", fragment, transform)
  ], {
    decompositions: [{
      parentCellId: transform.cellId,
      entryCellIds: [fragment.cellId],
      exitCellIds: [fragment.cellId],
      returnBindingAuthorityId: "binding:return:transform"
    }],
    edgeGroups: [
      {
        groupId: "group:pick", kind: "selection", edgeIds: [selectionLeft.edgeId, selectionRight.edgeId],
        policy: "exactly-one", exhaustive: true, exclusive: true, defaultEdgeId: selectionRight.edgeId
      },
      { groupId: "group:fanout", kind: "broadcast", edgeIds: [broadcastA.edgeId, broadcastB.edgeId], policy: "all" },
      {
        groupId: "group:join", kind: "join", edgeIds: [joinA.edgeId, joinB.edgeId],
        policy: "all-required", joinCellId: joinCell.cellId, requiredSlotIds: ["b", "a"]
      },
      { groupId: "group:loop", kind: "recurrence", edgeIds: [recurrenceEdge.edgeId], policy: "bounded" }
    ],
    recurrenceAuthorities: [{
      recurrenceAuthorityId: "recurrence:loop",
      continuationVariant: "RETRY",
      continuationVariants: ["RETRY", "REGENERATE"],
      stopVariant: "STOP",
      maximumIterations: 7,
      cancellationPolicy: "immediate",
      authorityDigest: D
    }]
  });
}

function admission() {
  return new AjvSchemaAdmission(KERNEL_SCHEMAS);
}

function valid(instance, schema) {
  const result = admission().validate(instance, schema);
  assert.equal(result.valid, true, JSON.stringify(result.errors, null, 2));
}

function assertSorted(pattern) {
  assert.deepEqual(pattern.participantCellIds, [...pattern.participantCellIds].sort(), pattern.patternId);
  assert.deepEqual(pattern.dataRefs, [...pattern.dataRefs].sort(), pattern.patternId);
  const fields = pattern.decisions.map((item) => item.field);
  assert.deepEqual(fields, [...fields].sort(), pattern.patternId);
}

test("binding the same graph twice is byte-identical and schema-valid", async () => {
  const { bindCapabilityExecution } = await loadBinder();
  const source = minimalGraph();
  const first = bindCapabilityExecution(source);
  const second = bindCapabilityExecution(source);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  valid(first.carrier, "fractal-execution-carrier.v1.schema.json");
  valid(first.patternCatalog, "execution-pattern.v1.schema.json");
  assert.equal(first.carrier.carrierType, "fractal-execution-carrier.v1");
  assert.equal(first.carrier.capabilityId, "minimal");
  assert.equal(first.carrier.features.length, 1);
  assert.equal(first.carrier.scenarioCells.length, 1);
  assert.equal(first.carrier.eventExecutionProjections.length, 1);
  const scenario = first.carrier.features[0].scenarios[0];
  assert.equal(scenario.scenarioId, "root");
  assert.equal(scenario.input.dataType, "request.v1");
  assert.equal(scenario.event.actionId, "authority:cell:scenario:root");
  assert.equal(scenario.outcome.product.dataType, "result.v1");
  assert.deepEqual(scenario.outcome.variants, [{ variantId: "terminal", terminal: true }]);
  const projection = first.carrier.eventExecutionProjections[0];
  assert.equal(projection.rootCellId, "cell:mechanic:first");
  assert.deepEqual(projection.cells.map((item) => item.cellId), ["cell:mechanic:first", "cell:mechanic:second"]);
  assert.deepEqual(projection.routes, [{
    fromCellId: "cell:mechanic:first",
    toCellId: "cell:mechanic:second",
    product: "semantic-value.v1",
    semanticProgress: "narrowing"
  }]);
  assert.equal(JSON.stringify(first.carrier).includes("expanding"), false);
});

test("every graph pattern lowers to one instance of the correct type", async () => {
  const { bindCapabilityExecution } = await loadBinder();
  const bound = bindCapabilityExecution(patternGraph());
  valid(bound.carrier, "fractal-execution-carrier.v1.schema.json");
  valid(bound.patternCatalog, "execution-pattern.v1.schema.json");
  const patterns = bound.patternCatalog.patterns;
  const byType = (type) => patterns.filter((item) => item.patternType === type);
  assert.equal(patterns.length, 7);
  assert.equal(byType("sequence").length, 1);
  assert.equal(byType("selection").length, 1);
  assert.equal(byType("broadcast").length, 1);
  assert.equal(byType("join").length, 1);
  assert.equal(byType("recurrence").length, 1);
  assert.equal(byType("return").length, 1);
  assert.equal(byType("for-each").length, 1);
  assert.deepEqual(patterns.map((item) => item.patternId), [...patterns.map((item) => item.patternId)].sort());
  for (const pattern of patterns) assertSorted(pattern);
  assert.equal(byType("return")[0].patternId, "decomposition:cell:mechanic:transform");

  const selection = byType("selection")[0];
  assert.deepEqual(selection.decisions.map((item) => item.field).sort(), ["defaultEdgeId", "selectsVariant"]);
  assert.deepEqual([...selection.decisions.find((item) => item.field === "selectsVariant").values].sort(), ["FALSE", "TRUE"]);
  assert.equal(selection.decisions.find((item) => item.field === "defaultEdgeId").default, "edge:selection:right");
  assert.ok(selection.dataRefs.includes("group:pick"));
  assert.ok(selection.dataRefs.includes("edge:selection:left"));

  const join = byType("join")[0];
  assert.deepEqual(join.decisions.map((item) => item.field).sort(), ["policy", "requiredSlotIds"]);
  assert.deepEqual(join.decisions.find((item) => item.field === "policy").values, ["all-required"]);
  assert.deepEqual(join.decisions.find((item) => item.field === "requiredSlotIds").values, ["a", "b"]);
  assert.ok(join.dataRefs.includes("cell:mechanic:join"));

  const recurrence = byType("recurrence")[0];
  assert.deepEqual(recurrence.decisions.find((item) => item.field === "continuationVariants").values, ["REGENERATE", "RETRY"]);
  assert.deepEqual(recurrence.decisions.find((item) => item.field === "stopVariant").values, ["STOP"]);
  assert.deepEqual(recurrence.decisions.find((item) => item.field === "maximumIterations").values, [7]);
  assert.deepEqual(recurrence.decisions.find((item) => item.field === "cancellationPolicy").values, ["immediate"]);
  assert.ok(recurrence.dataRefs.includes("recurrence:loop"));

  const fold = byType("for-each")[0];
  assert.deepEqual(fold.decisions.map((item) => item.field).sort(), ["elementContractId", "maximumIterations"]);
  assert.deepEqual(fold.decisions.find((item) => item.field === "elementContractId").values, ["case.v1"]);
  assert.deepEqual(fold.decisions.find((item) => item.field === "maximumIterations").values, [64]);
  assert.ok(fold.dataRefs.includes("cases.v1"));
  assert.ok(fold.dataRefs.includes("body:slot:fold:body"));
  assert.equal(fold.dataRefs.some((ref) => ref.includes("collection-path")), true);
  assert.equal(fold.dataRefs.includes("case.v1"), false);
  assert.equal(fold.dataRefs.includes("slot:fold:body"), false);
});

test("operations cover every required slot or the registry refuses explicitly", async () => {
  const { bindCapabilityExecution } = await loadBinder();
  const source = minimalGraph();
  const bound = bindCapabilityExecution(source);
  const slots = source.requiredProviderSlots;
  assert.equal(bound.operations.length, slots.length);
  assert.deepEqual(
    bound.operations.map((operation) => operation.operationId).sort(),
    slots.map((slot) => slot.slotId).sort()
  );
  for (const operation of bound.operations) {
    assert.equal(operation.cellId.includes("cell:mechanic:"), true);
    assert.ok(operation.providerModule, operation.mechanicId);
    assert.ok(operation.providerExport, operation.mechanicId);
    assert.ok(fs.existsSync(path.join(REPO_ROOT, operation.providerModule)), operation.providerModule);
  }
  const root = scenarioRoot();
  const ghost = cell("cell:mechanic:ghost", { parentCellId: root.cellId, mechanicId: "sda-unknown-mechanic.v1" });
  const unresolved = graph("unresolved", root, [root, ghost], []);
  assert.throws(
    () => bindCapabilityExecution(unresolved),
    /CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: 'sda-unknown-mechanic\.v1'/
  );
});

test("the estate equity graph binds with the compiled topology counts", {
  skip: process.env.SFX_EMBODY_ROOT ? false : "SFX_EMBODY_ROOT is not set"
}, async () => {
  const planPath = path.join(
    process.env.SFX_EMBODY_ROOT,
    "embodiments", "resolve-equity-market-price-evidence", "projected", "execution-plans",
    "consumer-execution-plan.node.v3.json"
  );
  const plan = JSON.parse(fs.readFileSync(planPath, "utf8"));
  const source = plan.canonicalGraph;
  assert.equal(source.cells.length, 149);
  assert.equal(source.edges.length, 160);
  assert.equal(source.decompositions.length, 4);
  assert.equal(source.edgeGroups.length, 12);
  assert.equal(source.recurrenceAuthorities.length, 1);
  assert.equal(source.requiredProviderSlots.length, 137);

  const { bindCapabilityExecution } = await loadBinder();
  const bound = bindCapabilityExecution(source);
  assert.equal(JSON.stringify(bound), JSON.stringify(bindCapabilityExecution(plan)));
  valid(bound.carrier, "fractal-execution-carrier.v1.schema.json");
  valid(bound.patternCatalog, "execution-pattern.v1.schema.json");

  assert.equal(bound.carrier.capabilityId, "resolve-equity-market-price-evidence");
  assert.equal(bound.carrier.features.length, 1);
  assert.equal(bound.carrier.scenarioCells.length, 1);
  assert.equal(bound.carrier.eventExecutionProjections.length, 1);
  assert.equal(bound.carrier.mechanicCircuits.length, 3);
  assert.equal(bound.carrier.providerCircuits.length, 2);
  assert.deepEqual(
    [...bound.carrier.mechanicCircuits].map((circuit) => circuit.parentExecutionCellId).sort(),
    [
      "cell:mechanic:resolve-equity-market-price-evidence.operation.1",
      "cell:mechanic:resolve-equity-market-price-evidence.operation.3",
      "cell:mechanic:resolve-equity-market-price-evidence.operation.5"
    ]
  );
  assert.deepEqual(
    bound.carrier.providerCircuits.flatMap((circuit) => circuit.cells.map((item) => item.cellId)).sort(),
    [
      "cell:mechanic:resolve-equity-market-price-evidence.operation.2",
      "cell:mechanic:resolve-equity-market-price-evidence.operation.4"
    ]
  );

  const patternCounts = {};
  for (const pattern of bound.patternCatalog.patterns) {
    patternCounts[pattern.patternType] = (patternCounts[pattern.patternType] ?? 0) + 1;
  }
  // The four decompositions lower to `return`; the frozen pattern enum has no decomposition type.
  assert.deepEqual(patternCounts, { selection: 11, recurrence: 1, sequence: 4, return: 4 });
  assert.equal(bound.patternCatalog.patterns.length, 20);

  assert.equal(bound.operations.length, source.requiredProviderSlots.length);
  for (const operation of bound.operations) {
    assert.ok(operation.providerModule, operation.mechanicId);
    assert.ok(operation.providerExport, operation.mechanicId);
    assert.ok(fs.existsSync(path.join(REPO_ROOT, operation.providerModule)), operation.providerModule);
  }
});
