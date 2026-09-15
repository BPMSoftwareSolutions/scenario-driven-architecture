import test from "node:test";
import assert from "node:assert/strict";
import {
  executeSequence,
  executeSelection,
  executeBroadcast,
  executeJoin,
  executeRecurrence,
  executeReturn,
  executeFailure,
  executeCancellation,
  executeForEach,
  executionPatternResolvers
} from "./execution-pattern-resolvers.mjs";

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
    "sequence", "selection", "broadcast", "join", "recurrence", "return", "failure", "cancellation", "for-each"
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

test("selection dispatches on the routed variant and carries the selected route id", async () => {
  const context = contextWith({
    "cell:route": () => outcome({ request: "x" }, "ADMIT"),
    "cell:admit": () => outcome({ admitted: true }, "SUCCESS")
  });
  const instance = pattern("selection", {
    participantCellIds: ["cell:route", "cell:admit", "cell:hold"],
    decisions: [
      { field: "cell:admit", values: ["ADMIT"] },
      { field: "cell:hold", values: ["HOLD"], default: true }
    ],
    exhaustive: true
  });
  const result = await executeSelection.execute(instance, { request: "x" }, context);
  assert.deepEqual(result, outcome({ admitted: true }, "SUCCESS", "completed", ["cell:admit"]));
  assert.deepEqual(context.calls.map((call) => call.cellId), ["cell:route", "cell:admit"]);
  assert.deepEqual(context.calls[1].input, { request: "x" });
});

test("selection uses the declared default when no variant matches", async () => {
  const context = contextWith({
    "cell:route": () => outcome({ request: "x" }, "OTHER"),
    "cell:hold": () => outcome({ held: true }, "SUCCESS")
  });
  const instance = pattern("selection", {
    participantCellIds: ["cell:route", "cell:admit", "cell:hold"],
    decisions: [
      { field: "cell:admit", values: ["ADMIT"] },
      { field: "cell:hold", values: ["HOLD"], default: true }
    ],
    exhaustive: true
  });
  const result = await executeSelection.execute(instance, { request: "x" }, context);
  assert.deepEqual(result, outcome({ held: true }, "SUCCESS", "completed", ["cell:hold"]));
  assert.deepEqual(context.calls.map((call) => call.cellId), ["cell:route", "cell:hold"]);
});

test("selection refuses an unmatched exhaustive decision", async () => {
  const context = contextWith({ "cell:route": () => outcome({}, "OTHER") });
  const instance = pattern("selection", {
    participantCellIds: ["cell:route"],
    decisions: [{ field: "cell:admit", values: ["ADMIT"] }],
    exhaustive: true
  });
  await assert.rejects(() => executeSelection.execute(instance, {}, context), /SELECTION_BRANCH_UNMATCHED/);
});

test("selection returns the routed outcome when a non-exhaustive decision does not match", async () => {
  const routed = outcome({}, "OTHER");
  const context = contextWith({ "cell:route": () => routed });
  const instance = pattern("selection", {
    participantCellIds: ["cell:route"],
    decisions: [{ field: "cell:admit", values: ["ADMIT"] }],
    exhaustive: false
  });
  const result = await executeSelection.execute(instance, {}, context);
  assert.equal(result, routed);
  assert.equal(context.calls.length, 1);
});

test("selection returns a non-completed selector outcome without dispatching", async () => {
  const context = contextWith({
    "cell:route": () => outcome({ code: "NO" }, "INPUT_REJECTED", "rejected"),
    "cell:admit": () => outcome("unreached")
  });
  const instance = pattern("selection", {
    participantCellIds: ["cell:route", "cell:admit"],
    decisions: [{ field: "cell:admit", values: ["ADMIT"] }],
    exhaustive: true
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
    participantCellIds: ["cell:leg-b", "cell:leg-a"],
    joinCellId: "cell:join",
    requiredSlotIds: ["b", "a"],
    policy: "all-required"
  });
  const result = await executeJoin.execute(instance, "input", context);
  assert.deepEqual(context.calls.map((call) => call.cellId), ["cell:leg-b", "cell:leg-a", "cell:join"]);
  assert.deepEqual(context.calls[2].input, { a: 1, b: 2 });
  assert.deepEqual(result, outcome({ joined: { a: 1, b: 2 } }));
});

test("join uses the last participant as the join cell when none is declared", async () => {
  const context = contextWith({
    "cell:leg": () => outcome(7),
    "cell:join": (input) => outcome(input)
  });
  const instance = pattern("join", {
    participantCellIds: ["cell:leg", "cell:join"],
    requiredSlotIds: ["value"],
    policy: "all-required"
  });
  const result = await executeJoin.execute(instance, "input", context);
  assert.deepEqual(result, outcome({ value: 7 }));
});

test("join first-admitted admits the first arrival and ignores later legs", async () => {
  const context = contextWith({
    "cell:slow": async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      return outcome("slow");
    },
    "cell:fast": () => outcome("fast"),
    "cell:join": (input) => outcome(input)
  });
  const instance = pattern("join", {
    participantCellIds: ["cell:slow", "cell:fast"],
    joinCellId: "cell:join",
    requiredSlotIds: ["slow", "fast"],
    policy: "first-admitted"
  });
  const result = await executeJoin.execute(instance, "input", context);
  assert.deepEqual(result, outcome({ fast: "fast" }));
  const joinCalls = context.calls.filter((call) => call.cellId === "cell:join");
  assert.equal(joinCalls.length, 1);
  assert.deepEqual(joinCalls[0].input, { fast: "fast" });
  await new Promise((resolve) => setTimeout(resolve, 40));
});

test("join refuses a required slot that no leg delivers", async () => {
  const context = contextWith({
    "cell:leg": () => outcome(1),
    "cell:join": () => outcome("unreached")
  });
  const instance = pattern("join", {
    participantCellIds: ["cell:leg"],
    joinCellId: "cell:join",
    requiredSlotIds: ["a", "b"],
    policy: "all-required"
  });
  await assert.rejects(() => executeJoin.execute(instance, "input", context), /JOIN_INPUT_UNSATISFIED/);
  assert.deepEqual(context.calls.map((call) => call.cellId), ["cell:leg"]);
});

test("recurrence loops on the continuation variant until the stop variant", async () => {
  const context = contextWith({
    "cell:loop": (input) => input.count < 2
      ? outcome({ count: input.count + 1 }, "CONTINUE")
      : outcome({ count: input.count + 1 }, "STOP")
  });
  const instance = pattern("recurrence", {
    participantCellIds: ["cell:loop"],
    continuationVariant: "CONTINUE",
    stopVariant: "STOP",
    maximumIterations: 3,
    cancellationPolicy: "immediate"
  });
  const result = await executeRecurrence.execute(instance, { count: 0 }, context);
  assert.deepEqual(result, outcome({ count: 3 }, "STOP"));
  assert.deepEqual(context.calls.map((call) => call.input.count), [0, 1, 2]);
});

test("recurrence continues on every declared continuation variant", async () => {
  const variants = ["RETRY", "REGENERATE", "STOP"];
  const context = contextWith({
    "cell:loop": (input) => outcome({ step: input.step + 1 }, variants[input.step])
  });
  const instance = pattern("recurrence", {
    participantCellIds: ["cell:loop"],
    continuationVariant: "RETRY",
    continuationVariants: ["RETRY", "REGENERATE"],
    stopVariant: "STOP",
    maximumIterations: 5,
    cancellationPolicy: "immediate"
  });
  const result = await executeRecurrence.execute(instance, { step: 0 }, context);
  assert.deepEqual(result, outcome({ step: 3 }, "STOP"));
  assert.equal(context.calls.length, 3);
});

test("recurrence throws RECURRENCE_BOUND_EXCEEDED past the declared maximum", async () => {
  const context = contextWith({
    "cell:loop": (input) => outcome({ count: input.count + 1 }, "CONTINUE")
  });
  const instance = pattern("recurrence", {
    participantCellIds: ["cell:loop"],
    continuationVariant: "CONTINUE",
    stopVariant: "STOP",
    maximumIterations: 3,
    cancellationPolicy: "immediate"
  });
  await assert.rejects(() => executeRecurrence.execute(instance, { count: 0 }, context), /RECURRENCE_BOUND_EXCEEDED/);
  assert.equal(context.calls.length, 4);
});

test("recurrence immediate cancellation returns the carried value without a further step", async () => {
  let cancelled = false;
  const context = contextWith({
    "cell:loop": () => {
      cancelled = true;
      return outcome({ count: 1 }, "CONTINUE");
    }
  }, { cancelled: () => cancelled });
  const instance = pattern("recurrence", {
    participantCellIds: ["cell:loop"],
    continuationVariant: "CONTINUE",
    stopVariant: "STOP",
    maximumIterations: 3,
    cancellationPolicy: "immediate"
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
      return outcome({ count: 1 }, "CONTINUE");
    }
  }, { cancelled: () => cancelled });
  const instance = pattern("recurrence", {
    participantCellIds: ["cell:loop"],
    continuationVariant: "CONTINUE",
    stopVariant: "STOP",
    maximumIterations: 3,
    cancellationPolicy: "route-cancelled"
  });
  const result = await executeRecurrence.execute(instance, { count: 0 }, context);
  assert.deepEqual(result, outcome({ count: 1 }, "CANCELLED", "cancelled"));
  assert.equal(context.calls.length, 1);
});

test("recurrence complete-current finishes the current iteration before cancelling", async () => {
  const context = contextWith({
    "cell:loop": () => outcome({ count: 9 }, "STOP")
  }, { cancelled: () => true });
  const instance = pattern("recurrence", {
    participantCellIds: ["cell:loop"],
    continuationVariant: "CONTINUE",
    stopVariant: "STOP",
    maximumIterations: 3,
    cancellationPolicy: "complete-current"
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

test("for-each folds a dataRefs collection with its fold index per element", async () => {
  const context = contextWith({
    "cell:body": (element, options) => outcome({ doubled: element.value * 2, step: options.iterationId })
  });
  const instance = pattern("for-each", {
    participantCellIds: ["cell:body"],
    dataRefs: ["/nested/cases"],
    maximumIterations: 4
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
    dataRefs: ["/a~1b/cases"],
    maximumIterations: 2
  });
  const result = await executeForEach.execute(instance, { "a/b": { cases: [1, 2] } }, context);
  assert.deepEqual(result, outcome([10, 20], "SUCCESS"));
});

test("for-each refuses a collection that is not an array", async () => {
  const context = contextWith({ "cell:body": () => outcome("unreached") });
  const instance = pattern("for-each", {
    participantCellIds: ["cell:body"],
    dataRefs: ["/cases"],
    maximumIterations: 4
  });
  const result = await executeForEach.execute(instance, { cases: "not-an-array" }, context);
  assert.deepEqual(result, outcome({ code: "FOR_EACH_COLLECTION_REJECTED", path: "/cases" }, "FAILURE", "failed"));
  assert.equal(context.calls.length, 0);
});

test("for-each throws FOR_EACH_BOUND_EXCEEDED when the collection exceeds the declared bound", async () => {
  const context = contextWith({ "cell:body": () => outcome("unreached") });
  const instance = pattern("for-each", {
    participantCellIds: ["cell:body"],
    dataRefs: ["/cases"],
    maximumIterations: 2
  });
  await assert.rejects(
    () => executeForEach.execute(instance, { cases: [1, 2, 3] }, context),
    /FOR_EACH_BOUND_EXCEEDED/
  );
  assert.equal(context.calls.length, 0);
});
