"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateExecutionClosure, canonicalStepOrder } = require("../validates-execution-closure");

const EXECUTION_ID = "conformance.closure-validator.execution";
const SCENARIO_ID = "conformance.closure-validator.scenario";

function observation(stepId, sequence, status, overrides) {
  return {
    observationType: "scenario-execution-observation.v1",
    executionId: EXECUTION_ID,
    rootExecutionId: EXECUTION_ID,
    parentExecutionId: null,
    scenarioId: SCENARIO_ID,
    stepId,
    sequence,
    status,
    observedAt: "2026-08-09T00:00:00.000Z",
    ...overrides
  };
}

test("canonical step order matches the admitted execution-vector instance", () => {
  assert.deepEqual(canonicalStepOrder(), [
    "admit-input",
    "resolve-event-authority",
    "execute-event-authority",
    "admit-outcome",
    "resolve-disposition"
  ]);
});

test("a full happy-path trace closes", () => {
  const steps = canonicalStepOrder();
  const trace = steps.map((stepId, sequence) => observation(stepId, sequence, "observed"));
  const result = evaluateExecutionClosure(trace);
  assert.equal(result.conforming, true);
  assert.equal(result.reason, undefined);
  assert.deepEqual(result.observedSteps, steps);
  assert.deepEqual(result.expectedSteps, steps);
});

test("an input-admission rejection closes after exactly one step", () => {
  const trace = [observation("admit-input", 0, "admission-rejected")];
  const result = evaluateExecutionClosure(trace);
  assert.equal(result.conforming, true);
  assert.deepEqual(result.observedSteps, ["admit-input"]);
});

test("an execution failure closes after exactly three steps", () => {
  const trace = [
    observation("admit-input", 0, "observed"),
    observation("resolve-event-authority", 1, "observed"),
    observation("execute-event-authority", 2, "execution-failed")
  ];
  const result = evaluateExecutionClosure(trace);
  assert.equal(result.conforming, true);
});

test("an outcome-admission rejection closes after exactly four steps", () => {
  const trace = [
    observation("admit-input", 0, "observed"),
    observation("resolve-event-authority", 1, "observed"),
    observation("execute-event-authority", 2, "observed"),
    observation("admit-outcome", 3, "admission-rejected")
  ];
  const result = evaluateExecutionClosure(trace);
  assert.equal(result.conforming, true);
});

test("a truncated trace with no failure status is an EXECUTION_LINEAGE_GAP", () => {
  const trace = [
    observation("admit-input", 0, "observed"),
    observation("resolve-event-authority", 1, "observed"),
    observation("execute-event-authority", 2, "observed")
  ];
  const result = evaluateExecutionClosure(trace);
  assert.equal(result.conforming, false);
  assert.match(result.reason, /^EXECUTION_LINEAGE_GAP/);
});

test("a skipped step is UNEXPECTED_STEP_ORDER", () => {
  const trace = [observation("admit-input", 0, "observed"), observation("execute-event-authority", 1, "observed")];
  const result = evaluateExecutionClosure(trace);
  assert.equal(result.conforming, false);
  assert.match(result.reason, /^UNEXPECTED_STEP_ORDER/);
});

test("a duplicated step observation is DUPLICATE_STEP_OBSERVATION", () => {
  const trace = [
    observation("admit-input", 0, "observed"),
    observation("admit-input", 1, "observed"),
    observation("resolve-event-authority", 2, "observed")
  ];
  const result = evaluateExecutionClosure(trace);
  assert.equal(result.conforming, false);
  assert.match(result.reason, /^DUPLICATE_STEP_OBSERVATION/);
});

test("mismatched lineage across the trace is LINEAGE_MISMATCH", () => {
  const trace = [
    observation("admit-input", 0, "observed"),
    observation("resolve-event-authority", 1, "observed", { executionId: "some-other-execution" })
  ];
  const result = evaluateExecutionClosure(trace);
  assert.equal(result.conforming, false);
  assert.match(result.reason, /^LINEAGE_MISMATCH/);
});

test("a non-final step recording a failure status is an EXECUTION_LINEAGE_GAP", () => {
  const trace = [
    observation("admit-input", 0, "admission-rejected"),
    observation("resolve-event-authority", 1, "observed")
  ];
  const result = evaluateExecutionClosure(trace);
  assert.equal(result.conforming, false);
  assert.match(result.reason, /^EXECUTION_LINEAGE_GAP/);
});

test("an out-of-order declared sequence is UNEXPECTED_STEP_ORDER", () => {
  const trace = [observation("admit-input", 0, "observed"), observation("resolve-event-authority", 5, "observed")];
  const result = evaluateExecutionClosure(trace);
  assert.equal(result.conforming, false);
  assert.match(result.reason, /^UNEXPECTED_STEP_ORDER/);
});

test("evaluateExecutionClosure rejects an empty trace outright", () => {
  assert.throws(() => evaluateExecutionClosure([]), /at least one observation/);
});
