import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  executeSequence,
  executeSelection,
  executeBroadcast,
  executeJoin,
  executeRecurrence,
  executeReturn,
  executeFailure,
  executeCancellation,
  executeDecomposition,
  executeForEach,
  executionPatternResolvers,
  codegenSequence,
  codegenSelection,
  codegenRecurrence,
  codegenExecutionPatternResolvers
} from "./execution-pattern-resolvers.mjs";

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const CORPUS = JSON.parse(readFileSync(
  path.join(REPOSITORY_ROOT, "conformance", "execution-patterns", "vectors.v1.json"),
  "utf8"
));

function outcome(value, variant, disposition = "completed", routes = []) {
  return Object.freeze({
    value,
    ...(variant === undefined ? {} : { variant }),
    disposition,
    routes: Object.freeze([...routes])
  });
}

function pattern(patternType, fields = {}) {
  return {
    patternId: `pattern:${patternType}`,
    patternType,
    participantCellIds: [],
    inputContractId: "input.v1",
    outputContractId: "output.v1",
    decisions: [],
    invariants: [],
    dataRefs: [],
    ...fields
  };
}

function contextWith(handlers, options = {}) {
  const calls = [];
  const context = {
    calls,
    async step(cellId, input, stepOptions) {
      calls.push({ cellId, input, options: stepOptions });
      const handler = handlers[cellId];
      if (typeof handler !== "function") throw new Error(`UNEXPECTED_STEP: '${cellId}'.`);
      return handler(input, stepOptions);
    },
    async stepMany(cellIds, input) {
      const outcomes = [];
      for (const cellId of cellIds) outcomes.push(await context.step(cellId, input));
      return outcomes;
    },
    ...(options.cancelled ? { cancelled: options.cancelled } : {})
  };
  return context;
}

test("registers one frozen execute-mode resolver per pattern type", () => {
  assert.deepEqual(executionPatternResolvers.map((resolver) => resolver.patternType), [
    "sequence", "selection", "broadcast", "join", "recurrence", "return", "failure", "cancellation",
    "decomposition", "for-each"
  ]);
  for (const resolver of executionPatternResolvers) {
    assert.equal(resolver.mode, "execute");
    assert.equal(typeof resolver.execute, "function");
    assert.ok(Object.isFrozen(resolver));
  }
});

test("sequence threads input through every participant and returns the last outcome", async () => {
  const context = contextWith({
    "cell:first": (input) => outcome(input + 1, "NEXT", "completed", ["route:first"]),
    "cell:second": (input) => outcome(input * 2, "NEXT")
  });
  const instance = pattern("sequence", { participantCellIds: ["cell:first", "cell:second"] });
  const result = await executeSequence.execute(instance, 1, context);
  assert.deepEqual(result, outcome(4, "NEXT"));
  assert.deepEqual(context.calls.map((call) => call.cellId), ["cell:first", "cell:second"]);
  assert.deepEqual(context.calls.map((call) => call.input), [1, 2]);
});

for (const disposition of ["failed", "rejected", "cancelled"]) {
  test(`sequence stops at a ${disposition} outcome`, async () => {
    const context = contextWith({
      "cell:first": (input) => outcome(input, "NEXT"),
      "cell:stop": () => outcome({ code: "STOPPED" }, "FAILURE", disposition),
      "cell:unreached": () => outcome("unreached")
    });
    const instance = pattern("sequence", { participantCellIds: ["cell:first", "cell:stop", "cell:unreached"] });
    const result = await executeSequence.execute(instance, "seed", context);
    assert.deepEqual(result, outcome({ code: "STOPPED" }, "FAILURE", disposition));
    assert.deepEqual(context.calls.map((call) => call.cellId), ["cell:first", "cell:stop"]);
  });
}

test("selection dispatches on the routed variant and carries the selected branch route", async () => {
  const context = contextWith({
    "cell:route": () => outcome({ request: "x" }, "ADMIT"),
    "cell:admit": () => outcome({ admitted: true }, "SUCCESS")
  });
  const instance = pattern("selection", {
    participantCellIds: ["cell:route", "cell:admit", "cell:hold"],
    decisions: [
      { field: "cell:admit", values: ["ADMIT"] },
      { field: "cell:hold", values: ["HOLD"] }
    ],
    selection: { defaultDecisionId: "cell:hold" }
  });
  const result = await executeSelection.execute(instance, { request: "x" }, context);
  assert.deepEqual(result, outcome({ admitted: true }, "SUCCESS", "completed", ["cell:admit"]));
  assert.deepEqual(context.calls.map((call) => call.cellId), ["cell:route", "cell:admit"]);
  assert.deepEqual(context.calls[1].input, { request: "x" });
});

test("selection uses the declared default decision when no variant matches", async () => {
  const context = contextWith({
    "cell:route": () => outcome({ request: "x" }, "OTHER"),
    "cell:hold": () => outcome({ held: true }, "SUCCESS")
  });
  const instance = pattern("selection", {
    participantCellIds: ["cell:route", "cell:admit", "cell:hold"],
    decisions: [
      { field: "cell:admit", values: ["ADMIT"] },
      { field: "cell:hold", values: ["HOLD"] }
    ],
    selection: { defaultDecisionId: "cell:hold" }
  });
  const result = await executeSelection.execute(instance, { request: "x" }, context);
  assert.deepEqual(result, outcome({ held: true }, "SUCCESS", "completed", ["cell:hold"]));
  assert.deepEqual(context.calls.map((call) => call.cellId), ["cell:route", "cell:hold"]);
});

test("selection uses a decision flagged default when no default decision id is declared", async () => {
  const context = contextWith({ "cell:route": () => outcome({}, "OTHER") });
  const instance = pattern("selection", {
    participantCellIds: ["cell:route"],
    decisions: [
      { field: "route:left", values: ["LEFT"] },
      { field: "route:right", values: ["RIGHT"], default: true }
    ]
  });
  const result = await executeSelection.execute(instance, {}, context);
  assert.deepEqual(result, outcome({}, "OTHER", "completed", ["route:right"]));
  assert.equal(context.calls.length, 1);
});

test("selection refuses an unmatched decision with no declared default", async () => {
  const context = contextWith({ "cell:route": () => outcome({}, "OTHER") });
  const instance = pattern("selection", {
    participantCellIds: ["cell:route"],
    decisions: [{ field: "cell:admit", values: ["ADMIT"] }]
  });
  await assert.rejects(() => executeSelection.execute(instance, {}, context), /SELECTION_BRANCH_UNMATCHED/);
});

test("selection returns a non-completed selector outcome without dispatching", async () => {
  const context = contextWith({
    "cell:route": () => outcome({ code: "NO" }, "INPUT_REJECTED", "rejected"),
    "cell:admit": () => outcome("unreached")
  });
  const instance = pattern("selection", {
    participantCellIds: ["cell:route", "cell:admit"],
    decisions: [{ field: "cell:admit", values: ["ADMIT"] }]
  });
  const result = await executeSelection.execute(instance, {}, context);
  assert.deepEqual(result, outcome({ code: "NO" }, "INPUT_REJECTED", "rejected"));
  assert.equal(context.calls.length, 1);
});

test("broadcast steps every participant with the same input and folds the values", async () => {
  const context = contextWith({
    "cell:a": (input) => outcome({ ...input, a: 1 }, "SUCCESS", "completed", ["route:a"]),
    "cell:b": (input) => outcome({ ...input, b: 2 }, "SUCCESS", "completed", ["route:b"])
  });
  const instance = pattern("broadcast", { participantCellIds: ["cell:a", "cell:b"] });
  const result = await executeBroadcast.execute(instance, { seed: 0 }, context);
  assert.deepEqual(result, outcome([{ seed: 0, a: 1 }, { seed: 0, b: 2 }], undefined, "completed", ["route:a", "route:b"]));
  assert.deepEqual(context.calls.map((call) => call.input), [{ seed: 0 }, { seed: 0 }]);
});

test("join buffers required slots and steps the join cell with the sorted buffer", async () => {
  const context = contextWith({
    "cell:leg-b": () => outcome(2),
    "cell:leg-a": () => outcome(1),
    "cell:join": (input) => outcome({ joined: input })
  });
  const instance = pattern("join", {
    participantCellIds: ["cell:leg-b", "cell:leg-a", "cell:join"],
    join: { policy: "all-required", requiredSlotIds: ["b", "a"], joinCellId: "cell:join" }
  });
  const result = await executeJoin.execute(instance, "input", context);
  assert.deepEqual(context.calls.map((call) => call.cellId), ["cell:leg-b", "cell:leg-a", "cell:join"]);
  assert.deepEqual(context.calls[2].input, { a: 1, b: 2 });
  assert.deepEqual(result, outcome({ joined: { a: 1, b: 2 } }));
});

test("join excludes the declared join cell from its legs", async () => {
  const context = contextWith({
    "cell:leg-a": () => outcome("a"),
    "cell:leg-b": () => outcome("b"),
    "cell:join": (input) => outcome(input)
  });
  const instance = pattern("join", {
    participantCellIds: ["cell:join", "cell:leg-a", "cell:leg-b"],
    join: { policy: "all-required", requiredSlotIds: ["a", "b"], joinCellId: "cell:join" }
  });
  const result = await executeJoin.execute(instance, "input", context);
  assert.deepEqual(result, outcome({ a: "a", b: "b" }));
  assert.deepEqual(context.calls.map((call) => call.cellId), ["cell:leg-a", "cell:leg-b", "cell:join"]);
});

test("join uses the last participant as the join cell when none is declared", async () => {
  const context = contextWith({
    "cell:leg": () => outcome(7),
    "cell:join": (input) => outcome(input)
  });
  const instance = pattern("join", {
    participantCellIds: ["cell:leg", "cell:join"],
    join: { policy: "all-required", requiredSlotIds: ["value"] }
  });
  const result = await executeJoin.execute(instance, "input", context);
  assert.deepEqual(result, outcome({ value: 7 }));
});

test("join first-admitted admits the first declared leg and never steps later legs", async () => {
  const context = contextWith({
    "cell:first": () => outcome("first"),
    "cell:second": () => outcome("second"),
    "cell:join": (input) => outcome(input)
  });
  const instance = pattern("join", {
    participantCellIds: ["cell:first", "cell:second", "cell:join"],
    join: { policy: "first-admitted", requiredSlotIds: ["first", "second"], joinCellId: "cell:join" }
  });
  const result = await executeJoin.execute(instance, "input", context);
  assert.deepEqual(result, outcome({ first: "first" }));
  assert.deepEqual(context.calls.map((call) => call.cellId), ["cell:first", "cell:join"]);
});

test("join first-admitted returns a non-completed first admitted leg", async () => {
  const rejected = outcome({ code: "NO" }, "INPUT_REJECTED", "rejected");
  const context = contextWith({
    "cell:first": () => rejected,
    "cell:second": () => outcome("second"),
    "cell:join": () => outcome("unreached")
  });
  const instance = pattern("join", {
    participantCellIds: ["cell:first", "cell:second", "cell:join"],
    join: { policy: "first-admitted", requiredSlotIds: ["first", "second"], joinCellId: "cell:join" }
  });
  const result = await executeJoin.execute(instance, "input", context);
  assert.equal(result, rejected);
  assert.deepEqual(context.calls.map((call) => call.cellId), ["cell:first"]);
});

test("join refuses a required slot that no leg delivers", async () => {
  const context = contextWith({
    "cell:leg": () => outcome(1),
    "cell:join": () => outcome("unreached")
  });
  const instance = pattern("join", {
    participantCellIds: ["cell:leg", "cell:join"],
    join: { policy: "all-required", requiredSlotIds: ["a", "b"], joinCellId: "cell:join" }
  });
  await assert.rejects(() => executeJoin.execute(instance, "input", context), /JOIN_INPUT_UNSATISFIED/);
  assert.deepEqual(context.calls.map((call) => call.cellId), ["cell:leg"]);
});

test("recurrence loops on the continuation variant until the stop variant", async () => {
  const context = contextWith({
    "cell:loop": (input) => input.count < 2
      ? outcome({ count: input.count + 1 }, "continue")
      : outcome({ count: input.count + 1 }, "stop")
  });
  const instance = pattern("recurrence", {
    participantCellIds: ["cell:loop"],
    recurrence: {
      continuationVariants: ["continue"],
      stopVariant: "stop",
      maximumIterations: 3,
      cancellationPolicy: "immediate"
    }
  });
  const result = await executeRecurrence.execute(instance, { count: 0 }, context);
  assert.deepEqual(result, outcome({ count: 3 }, "stop"));
  assert.deepEqual(context.calls.map((call) => call.input.count), [0, 1, 2]);
});

test("recurrence matches continuation and stop variants declared as semantic ids", async () => {
  const context = contextWith({
    "cell:loop": (input) => input.step < 1
      ? outcome({ step: input.step + 1 }, "CONTINUE")
      : outcome({ step: input.step + 1 }, "STOP")
  });
  const instance = pattern("recurrence", {
    participantCellIds: ["cell:loop"],
    recurrence: {
      continuationVariants: ["continue"],
      stopVariant: "stop",
      maximumIterations: 3,
      cancellationPolicy: "immediate"
    }
  });
  const result = await executeRecurrence.execute(instance, { step: 0 }, context);
  assert.deepEqual(result, outcome({ step: 2 }, "STOP"));
  assert.equal(context.calls.length, 2);
});

test("recurrence continues on every declared continuation variant", async () => {
  const variants = ["RETRY", "REGENERATE", "STOP"];
  const context = contextWith({
    "cell:loop": (input) => outcome({ step: input.step + 1 }, variants[input.step])
  });
  const instance = pattern("recurrence", {
    participantCellIds: ["cell:loop"],
    recurrence: {
      continuationVariants: ["retry", "regenerate"],
      stopVariant: "stop",
      maximumIterations: 5,
      cancellationPolicy: "immediate"
    }
  });
  const result = await executeRecurrence.execute(instance, { step: 0 }, context);
  assert.deepEqual(result, outcome({ step: 3 }, "STOP"));
  assert.equal(context.calls.length, 3);
});

test("recurrence throws RECURRENCE_BOUND_EXCEEDED past the declared maximum", async () => {
  const context = contextWith({
    "cell:loop": (input) => outcome({ count: input.count + 1 }, "continue")
  });
  const instance = pattern("recurrence", {
    participantCellIds: ["cell:loop"],
    recurrence: {
      continuationVariants: ["continue"],
      stopVariant: "stop",
      maximumIterations: 3,
      cancellationPolicy: "immediate"
    }
  });
  await assert.rejects(() => executeRecurrence.execute(instance, { count: 0 }, context), /RECURRENCE_BOUND_EXCEEDED/);
  assert.equal(context.calls.length, 4);
});

test("recurrence immediate cancellation returns the carried value without a further step", async () => {
  let cancelled = false;
  const context = contextWith({
    "cell:loop": () => {
      cancelled = true;
      return outcome({ count: 1 }, "continue");
    }
  }, { cancelled: () => cancelled });
  const instance = pattern("recurrence", {
    participantCellIds: ["cell:loop"],
    recurrence: {
      continuationVariants: ["continue"],
      stopVariant: "stop",
      maximumIterations: 3,
      cancellationPolicy: "immediate"
    }
  });
  const result = await executeRecurrence.execute(instance, { count: 0 }, context);
  assert.deepEqual(result, outcome({ count: 1 }, "CANCELLED", "cancelled"));
  assert.equal(context.calls.length, 1);
});

test("recurrence route-cancelled cancellation stops at the iteration boundary", async () => {
  let cancelled = false;
  const context = contextWith({
    "cell:loop": () => {
      cancelled = true;
      return outcome({ count: 1 }, "continue");
    }
  }, { cancelled: () => cancelled });
  const instance = pattern("recurrence", {
    participantCellIds: ["cell:loop"],
    recurrence: {
      continuationVariants: ["continue"],
      stopVariant: "stop",
      maximumIterations: 3,
      cancellationPolicy: "route-cancelled"
    }
  });
  const result = await executeRecurrence.execute(instance, { count: 0 }, context);
  assert.deepEqual(result, outcome({ count: 1 }, "CANCELLED", "cancelled"));
  assert.equal(context.calls.length, 1);
});

test("recurrence complete-current finishes the current iteration before cancelling", async () => {
  const context = contextWith({
    "cell:loop": () => outcome({ count: 9 }, "stop")
  }, { cancelled: () => true });
  const instance = pattern("recurrence", {
    participantCellIds: ["cell:loop"],
    recurrence: {
      continuationVariants: ["continue"],
      stopVariant: "stop",
      maximumIterations: 3,
      cancellationPolicy: "complete-current"
    }
  });
  const result = await executeRecurrence.execute(instance, { count: 0 }, context);
  assert.deepEqual(result, outcome({ count: 9 }, "CANCELLED", "cancelled"));
  assert.equal(context.calls.length, 1);
});

test("return propagates a stepped outcome to the parent scope", async () => {
  const context = contextWith({
    "cell:exit": () => outcome({ done: true }, "STOP", "completed", ["route:exit"])
  });
  const instance = pattern("return", { participantCellIds: ["cell:exit"] });
  const result = await executeReturn.execute(instance, "child", context);
  assert.deepEqual(result, outcome({ done: true }, "STOP", "completed", ["route:exit"]));
  assert.equal(context.calls.length, 1);
});

test("return propagates an already-resolved outcome without stepping", async () => {
  const context = contextWith({});
  const instance = pattern("return", { participantCellIds: ["cell:exit"] });
  const result = await executeReturn.execute(instance, outcome({ done: true }, "STOP", "completed", ["route:exit"]), context);
  assert.deepEqual(result, outcome({ done: true }, "STOP", "completed", ["route:exit"]));
  assert.equal(context.calls.length, 0);
});

test("failure disposes the source outcome as failed with its value and variant", async () => {
  const context = contextWith({
    "cell:source": () => outcome({ code: "CELL_EXECUTION_FAILED" }, "FAILURE", "rejected", ["route:failure"])
  });
  const instance = pattern("failure", { participantCellIds: ["cell:source"] });
  const result = await executeFailure.execute(instance, "input", context);
  assert.deepEqual(result, outcome({ code: "CELL_EXECUTION_FAILED" }, "FAILURE", "failed", ["route:failure"]));
});

test("cancellation produces a cancelled outcome carrying the source value", async () => {
  const context = contextWith({
    "cell:source": () => outcome({ work: "stopped" }, "STOP", "completed", ["route:cancel"])
  });
  const instance = pattern("cancellation", { participantCellIds: ["cell:source"] });
  const result = await executeCancellation.execute(instance, "input", context);
  assert.deepEqual(result, outcome({ work: "stopped" }, "CANCELLED", "cancelled", ["route:cancel"]));
});

test("decomposition passes the exit outcome through to the parent scope", async () => {
  const context = contextWith({
    "cell:exit": () => outcome({ done: true }, "STOP", "completed", ["route:exit"])
  });
  const instance = pattern("decomposition", {
    participantCellIds: ["cell:exit"],
    decomposition: {
      entryCellIds: ["cell:entry"],
      exitCellIds: ["cell:exit"],
      returnBindingAuthorityId: "binding:return:child"
    }
  });
  const result = await executeDecomposition.execute(instance, "child", context);
  assert.deepEqual(result, outcome({ done: true }, "STOP", "completed", ["route:exit"]));
  assert.deepEqual(context.calls.map((call) => call.cellId), ["cell:exit"]);
});

test("decomposition passes an already-resolved outcome through without stepping", async () => {
  const context = contextWith({});
  const instance = pattern("decomposition", {
    participantCellIds: ["cell:exit"],
    decomposition: {
      entryCellIds: ["cell:entry"],
      exitCellIds: ["cell:exit"],
      returnBindingAuthorityId: "binding:return:child"
    }
  });
  const result = await executeDecomposition.execute(instance, outcome({ done: true }, "STOP", "completed", []), context);
  assert.deepEqual(result, outcome({ done: true }, "STOP", "completed", []));
  assert.equal(context.calls.length, 0);
});

test("for-each folds the declared collection with its fold index per element", async () => {
  const context = contextWith({
    "cell:body": (element, options) => outcome({ doubled: element.value * 2, step: options.iterationId })
  });
  const instance = pattern("for-each", {
    participantCellIds: ["cell:body"],
    forEach: {
      collectionValuePath: "/nested/cases",
      elementContractId: "case.v1",
      maximumIterations: 4,
      bodyCellId: "cell:body"
    }
  });
  const result = await executeForEach.execute(instance, { nested: { cases: [{ value: 1 }, { value: 2 }] } }, context);
  assert.deepEqual(result, outcome([
    { doubled: 2, step: "fold:0" },
    { doubled: 4, step: "fold:1" }
  ], "SUCCESS"));
  assert.deepEqual(context.calls.map((call) => call.input), [{ value: 1 }, { value: 2 }]);
  assert.deepEqual(context.calls.map((call) => call.options), [{ iterationId: "fold:0" }, { iterationId: "fold:1" }]);
});

test("for-each reads escaped JSON pointer segments like the scheduler", async () => {
  const context = contextWith({ "cell:body": (element) => outcome(element * 10) });
  const instance = pattern("for-each", {
    participantCellIds: ["cell:body"],
    forEach: {
      collectionValuePath: "/a~1b/cases",
      elementContractId: "case.v1",
      maximumIterations: 2,
      bodyCellId: "cell:body"
    }
  });
  const result = await executeForEach.execute(instance, { "a/b": { cases: [1, 2] } }, context);
  assert.deepEqual(result, outcome([10, 20], "SUCCESS"));
});

test("for-each refuses a collection that is not an array", async () => {
  const context = contextWith({ "cell:body": () => outcome("unreached") });
  const instance = pattern("for-each", {
    participantCellIds: ["cell:body"],
    forEach: {
      collectionValuePath: "/cases",
      elementContractId: "case.v1",
      maximumIterations: 4,
      bodyCellId: "cell:body"
    }
  });
  const result = await executeForEach.execute(instance, { cases: "not-an-array" }, context);
  assert.deepEqual(result, outcome({ code: "FOR_EACH_COLLECTION_REJECTED", path: "/cases" }, "FAILURE", "failed"));
  assert.equal(context.calls.length, 0);
});

test("for-each throws FOR_EACH_BOUND_EXCEEDED when the collection exceeds the declared bound", async () => {
  const context = contextWith({ "cell:body": () => outcome("unreached") });
  const instance = pattern("for-each", {
    participantCellIds: ["cell:body"],
    forEach: {
      collectionValuePath: "/cases",
      elementContractId: "case.v1",
      maximumIterations: 2,
      bodyCellId: "cell:body"
    }
  });
  await assert.rejects(
    () => executeForEach.execute(instance, { cases: [1, 2, 3] }, context),
    /FOR_EACH_BOUND_EXCEEDED/
  );
  assert.equal(context.calls.length, 0);
});

// The corpus encodes the external cancellation probe as a boolean `cancelled`
// on the vector input.
function corpusContext(vector) {
  const pending = new Map(Object.entries(vector.stepsByCell ?? {})
    .map(([cellId, steps]) => [cellId, [...steps]]));
  const cancelled = vector.input !== null && typeof vector.input === "object" && !Array.isArray(vector.input) &&
    vector.input.cancelled === true;
  const context = {
    async step(cellId, input, options) {
      const queue = pending.get(cellId);
      if (queue === undefined || queue.length === 0) {
        throw new Error(`VECTOR_UNDECLARED_STEP: '${vector.vectorId}' '${cellId}'.`);
      }
      const step = queue.shift();
      return outcome(step.value, step.variant, step.disposition ?? "completed");
    },
    async stepMany(cellIds, input) {
      const outcomes = [];
      for (const cellId of cellIds) outcomes.push(await context.step(cellId, input));
      return outcomes;
    },
    cancelled: () => cancelled
  };
  return context;
}

async function runCorpusVector(vector) {
  const resolver = executionPatternResolvers.find((item) => item.patternType === vector.pattern.patternType);
  assert.ok(resolver, `no resolver for '${vector.pattern.patternType}'`);
  let result;
  try {
    result = await resolver.execute(vector.pattern, vector.input, corpusContext(vector));
  } catch (error) {
    if (vector.expected.refused !== undefined) {
      assert.match(String(error?.message), new RegExp(vector.expected.refused));
      return;
    }
    throw error;
  }
  assert.equal(vector.expected.refused, undefined, `expected refusal '${vector.expected.refused}'`);
  if (Object.hasOwn(vector.expected, "value")) assert.deepEqual(result.value, vector.expected.value);
  if (Object.hasOwn(vector.expected, "variant")) assert.equal(result.variant, vector.expected.variant);
  if (Object.hasOwn(vector.expected, "disposition")) assert.equal(result.disposition, vector.expected.disposition);
  if (Object.hasOwn(vector.expected, "routes")) assert.deepEqual([...result.routes], vector.expected.routes);
}

function compileEmitted(source) {
  return new Function(`return (${source});`)();
}

function codegenReference(cellId) {
  return `operations[${JSON.stringify(cellId)}]`;
}

test("registers one frozen codegen-mode resolver for sequence, selection and recurrence", () => {
  assert.deepEqual(codegenExecutionPatternResolvers.map((resolver) => resolver.patternType), [
    "sequence", "selection", "recurrence"
  ]);
  for (const resolver of codegenExecutionPatternResolvers) {
    assert.equal(resolver.mode, "codegen");
    assert.equal(typeof resolver.emit, "function");
    assert.ok(Object.isFrozen(resolver));
  }
});

test("sequence codegen emits an awaited chain that runs to the execute outcome", async () => {
  const instance = pattern("sequence", { participantCellIds: ["cell:first", "cell:second"] });
  const emitted = codegenSequence.emit(instance, { language: "javascript", operationRef: codegenReference });
  assert.match(emitted, /outcome = await operations\["cell:first"\]\(current\);/);
  assert.match(emitted, /outcome = await operations\["cell:second"\]\(current\);/);
  const operations = {
    "cell:first": async (input) => outcome(input + 1, "NEXT", "completed", ["route:first"]),
    "cell:second": async (input) => outcome(input * 2, "NEXT")
  };
  const executed = await executeSequence.execute(instance, 1, contextWith({
    "cell:first": (input) => outcome(input + 1, "NEXT", "completed", ["route:first"]),
    "cell:second": (input) => outcome(input * 2, "NEXT")
  }));
  const compiled = await compileEmitted(emitted)(1, operations, null);
  assert.deepEqual(compiled, executed);
  assert.deepEqual(compiled, outcome(4, "NEXT"));
});

test("selection codegen emits a switch with the declared default and runs to the execute outcome", async () => {
  const instance = pattern("selection", {
    participantCellIds: ["cell:route", "cell:admit", "cell:hold"],
    decisions: [
      { field: "cell:admit", values: ["ADMIT"] },
      { field: "cell:hold", values: ["HOLD"] }
    ],
    selection: { defaultDecisionId: "cell:hold" }
  });
  const emitted = codegenSelection.emit(instance, { language: "javascript", operationRef: codegenReference });
  assert.match(emitted, /switch \(routed\.variant\)/);
  assert.match(emitted, /case "ADMIT":/);
  assert.match(emitted, /default:/);
  const handlers = {
    "cell:route": (input) => outcome(input, "ADMIT"),
    "cell:admit": () => outcome({ admitted: true }, "SUCCESS"),
    "cell:hold": () => outcome({ held: true }, "SUCCESS")
  };
  const operations = Object.fromEntries(Object.entries(handlers).map(([cellId, handler]) => [cellId, async (input) => handler(input)]));
  const executed = await executeSelection.execute(instance, { request: "x" }, contextWith(handlers));
  const compiled = await compileEmitted(emitted)({ request: "x" }, operations, null);
  assert.deepEqual(compiled, executed);
  assert.deepEqual(compiled, outcome({ admitted: true }, "SUCCESS", "completed", ["cell:admit"]));

  const defaulted = pattern("selection", {
    participantCellIds: ["cell:route", "cell:admit", "cell:hold"],
    decisions: [
      { field: "cell:admit", values: ["ADMIT"] },
      { field: "cell:hold", values: ["HOLD"] }
    ],
    selection: { defaultDecisionId: "cell:hold" }
  });
  const routed = {
    "cell:route": () => outcome({ request: "x" }, "OTHER"),
    "cell:hold": () => outcome({ held: true }, "SUCCESS")
  };
  const executedDefault = await executeSelection.execute(defaulted, { request: "x" }, contextWith(routed));
  const compiledDefault = await compileEmitted(codegenSelection.emit(defaulted, {
    language: "javascript", operationRef: codegenReference
  }))({ request: "x" }, { "cell:route": async () => routed["cell:route"](), "cell:hold": async () => routed["cell:hold"]() }, null);
  assert.deepEqual(compiledDefault, executedDefault);
  assert.deepEqual(compiledDefault, outcome({ held: true }, "SUCCESS", "completed", ["cell:hold"]));
});

test("selection codegen routes a non-participant decision to the routed outcome with the declared route", async () => {
  const instance = pattern("selection", {
    participantCellIds: ["cell:route"],
    decisions: [{ field: "route:right", values: ["RIGHT"], default: true }]
  });
  const emitted = codegenSelection.emit(instance, { language: "javascript", operationRef: codegenReference });
  const executed = await executeSelection.execute(instance, {}, contextWith({
    "cell:route": () => outcome({}, "OTHER")
  }));
  const compiled = await compileEmitted(emitted)({}, { "cell:route": async () => outcome({}, "OTHER") }, null);
  assert.deepEqual(compiled, executed);
  assert.deepEqual(compiled, outcome({}, "OTHER", "completed", ["route:right"]));
});

test("selection codegen refuses a pattern without a routing participant", () => {
  const instance = pattern("selection", { participantCellIds: [] });
  assert.throws(
    () => codegenSelection.emit(instance, { language: "javascript", operationRef: codegenReference }),
    /SELECTION_BRANCH_UNMATCHED/
  );
});

test("selection codegen throws at runtime when no decision matches and no default is declared", async () => {
  const instance = pattern("selection", {
    participantCellIds: ["cell:route"],
    decisions: [{ field: "cell:admit", values: ["ADMIT"] }]
  });
  const emitted = codegenSelection.emit(instance, { language: "javascript", operationRef: codegenReference });
  const compiled = compileEmitted(emitted);
  await assert.rejects(
    () => compiled({}, { "cell:route": async () => outcome({}, "OTHER") }, null),
    /SELECTION_BRANCH_UNMATCHED/
  );
});

test("recurrence codegen emits a bounded loop over the continuation and stop variants", async () => {
  const instance = pattern("recurrence", {
    participantCellIds: ["cell:loop"],
    recurrence: {
      continuationVariants: ["continue"],
      stopVariant: "stop",
      maximumIterations: 3,
      cancellationPolicy: "immediate"
    }
  });
  const emitted = codegenRecurrence.emit(instance, { language: "javascript", operationRef: codegenReference });
  assert.match(emitted, /for \(let iterations = 0; ; iterations \+= 1\)/);
  assert.match(emitted, /RECURRENCE_BOUND_EXCEEDED/);
  const handler = (input) => input.count < 2
    ? outcome({ count: input.count + 1 }, "CONTINUE")
    : outcome({ count: input.count + 1 }, "STOP");
  const executed = await executeRecurrence.execute(instance, { count: 0 }, contextWith({ "cell:loop": handler }));
  const compiled = await compileEmitted(emitted)({ count: 0 }, { "cell:loop": async (input) => handler(input) }, null);
  assert.deepEqual(compiled, executed);
  assert.deepEqual(compiled, outcome({ count: 3 }, "STOP"));

  const bound = pattern("recurrence", {
    participantCellIds: ["cell:loop"],
    recurrence: {
      continuationVariants: ["continue"],
      stopVariant: "stop",
      maximumIterations: 3,
      cancellationPolicy: "immediate"
    }
  });
  const unbounded = (input) => outcome({ count: input.count + 1 }, "CONTINUE");
  const boundEmitted = compileEmitted(codegenRecurrence.emit(bound, {
    language: "javascript", operationRef: codegenReference
  }));
  await assert.rejects(() => boundEmitted({ count: 0 }, { "cell:loop": async (input) => unbounded(input) }, null),
    /RECURRENCE_BOUND_EXCEEDED/);
});

test("recurrence codegen honours immediate and complete-current cancellation", async () => {
  const instance = pattern("recurrence", {
    participantCellIds: ["cell:loop"],
    recurrence: {
      continuationVariants: ["continue"],
      stopVariant: "stop",
      maximumIterations: 3,
      cancellationPolicy: "immediate"
    }
  });
  let executedCancelled = false;
  const executed = await executeRecurrence.execute(instance, { count: 0 }, contextWith({
    "cell:loop": () => {
      executedCancelled = true;
      return outcome({ count: 1 }, "CONTINUE");
    }
  }, { cancelled: () => executedCancelled }));
  let compiledCancelled = false;
  const compiled = await compileEmitted(codegenRecurrence.emit(instance, {
    language: "javascript", operationRef: codegenReference
  }))({ count: 0 }, {
    "cell:loop": async () => {
      compiledCancelled = true;
      return outcome({ count: 1 }, "CONTINUE");
    }
  }, () => compiledCancelled);
  assert.deepEqual(compiled, executed);
  assert.deepEqual(compiled, outcome({ count: 1 }, "CANCELLED", "cancelled"));

  const current = pattern("recurrence", {
    participantCellIds: ["cell:loop"],
    recurrence: {
      continuationVariants: ["continue"],
      stopVariant: "stop",
      maximumIterations: 3,
      cancellationPolicy: "complete-current"
    }
  });
  const stopped = () => outcome({ count: 9 }, "STOP");
  const executedCurrent = await executeRecurrence.execute(current, { count: 0 }, contextWith({ "cell:loop": stopped }, { cancelled: () => true }));
  const compiledCurrent = await compileEmitted(codegenRecurrence.emit(current, {
    language: "javascript", operationRef: codegenReference
  }))({ count: 0 }, { "cell:loop": async () => stopped() }, () => true);
  assert.deepEqual(compiledCurrent, executedCurrent);
  assert.deepEqual(compiledCurrent, outcome({ count: 9 }, "CANCELLED", "cancelled"));
});

test("recurrence codegen refuses a pattern without a recurrence declaration", () => {
  const instance = pattern("recurrence", { participantCellIds: ["cell:loop"] });
  assert.throws(
    () => codegenRecurrence.emit(instance, { language: "javascript", operationRef: codegenReference }),
    /RECURRENCE_BOUND_EXCEEDED/
  );
});

test("codegen refuses an operation reference that does not resolve to a callable name", () => {
  const instance = pattern("sequence", { participantCellIds: ["cell:first"] });
  assert.throws(
    () => codegenSequence.emit(instance, { language: "javascript", operationRef: () => "" }),
    /CODEGEN_OPERATION_REFERENCE_MISSING/
  );
});

test("the shared corpus declares a vector for every registered pattern type", () => {
  assert.equal(CORPUS.corpusType, "execution-pattern-vectors.v1");
  assert.deepEqual(
    [...new Set(CORPUS.vectors.map((vector) => vector.pattern.patternType))].sort(),
    executionPatternResolvers.map((resolver) => resolver.patternType).sort()
  );
});

for (const vector of CORPUS.vectors) {
  test(`corpus vector '${vector.vectorId}' reaches its declared parity expectation`, async () => {
    await runCorpusVector(vector);
  });
}
