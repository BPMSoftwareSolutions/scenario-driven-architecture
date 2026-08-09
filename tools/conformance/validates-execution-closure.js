#!/usr/bin/env node
"use strict";

/**
 * Execution Closure: proves that one scenario execution's recorded
 * scenario-execution-observation.v1 trace fully accounts for the
 * canonical execution vector (kernel/contracts/execution/scenario-kernel-
 * execution-vector.json) — see governance rules K011-K013. A conforming
 * trace is an exact, gap-free, canonical-order prefix of the vector's
 * steps with consistent lineage throughout, and — if the run stopped
 * before the final step — a non-"observed" status on exactly that last
 * step, never earlier and never absent.
 *
 * Pure function over plain observation objects (the shape produced by any
 * ExecutionObserver.observe call, any language) — no knowledge of which
 * embodiment or adapter produced them. tools/conformance/observes-
 * execution-closure.js is the one place that actually runs a real kernel
 * and feeds its trace through this; tools/conformance/tests/execution-
 * closure.test.js exercises this function directly against synthetic
 * traces covering every canonical failure mode.
 */

const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("./discovers-language-bindings");

const EXECUTION_VECTOR_PATH = path.join(
  REPO_ROOT,
  "kernel",
  "contracts",
  "execution",
  "scenario-kernel-execution-vector.json"
);

function canonicalStepOrder() {
  const vector = JSON.parse(fs.readFileSync(EXECUTION_VECTOR_PATH, "utf8"));
  return vector.steps.map((step) => step.stepId);
}

function verdict(executionId, observedStepIds, canonicalSteps, conforming, reason) {
  return {
    executionClosureType: "scenario-kernel-execution-closure.v1",
    executionId,
    conforming,
    observedSteps: observedStepIds,
    expectedSteps: canonicalSteps.slice(0, observedStepIds.length),
    ...(reason ? { reason } : {})
  };
}

/**
 * @param {Array<{executionId:string, rootExecutionId:string, parentExecutionId?:string|null, scenarioId:string, stepId:string, sequence:number, status:string}>} observations
 *   Every scenario-execution-observation.v1 recorded for exactly one
 *   scenario execution, in emission order. Must be non-empty — a trace
 *   with zero observations isn't a degenerate closure verdict, it's a
 *   caller error (there is always at least one canonical step attempted).
 */
function evaluateExecutionClosure(observations) {
  if (!observations || observations.length === 0) {
    throw new Error("evaluateExecutionClosure requires at least one observation for the execution being evaluated.");
  }

  const canonicalSteps = canonicalStepOrder();
  const executionId = observations[0].executionId;
  const rootExecutionId = observations[0].rootExecutionId;
  const parentExecutionId = observations[0].parentExecutionId ?? null;
  const scenarioId = observations[0].scenarioId;
  const observedStepIds = observations.map((o) => o.stepId);

  for (const observation of observations) {
    if (
      observation.executionId !== executionId ||
      observation.rootExecutionId !== rootExecutionId ||
      (observation.parentExecutionId ?? null) !== parentExecutionId ||
      observation.scenarioId !== scenarioId
    ) {
      return verdict(
        executionId,
        observedStepIds,
        canonicalSteps,
        false,
        "LINEAGE_MISMATCH: not every observation in this trace shares the same executionId/rootExecutionId/parentExecutionId/scenarioId"
      );
    }
  }

  const seen = new Set();
  for (const stepId of observedStepIds) {
    if (seen.has(stepId)) {
      return verdict(
        executionId,
        observedStepIds,
        canonicalSteps,
        false,
        `DUPLICATE_STEP_OBSERVATION: step '${stepId}' was observed more than once`
      );
    }
    seen.add(stepId);
  }

  const expectedPrefix = canonicalSteps.slice(0, observedStepIds.length);
  for (let i = 0; i < observedStepIds.length; i++) {
    if (observedStepIds[i] !== expectedPrefix[i]) {
      return verdict(
        executionId,
        observedStepIds,
        canonicalSteps,
        false,
        `UNEXPECTED_STEP_ORDER: expected step '${expectedPrefix[i]}' at position ${i}, observed '${observedStepIds[i]}'`
      );
    }
    if (observations[i].sequence !== i) {
      return verdict(
        executionId,
        observedStepIds,
        canonicalSteps,
        false,
        `UNEXPECTED_STEP_ORDER: step '${observedStepIds[i]}' declared sequence ${observations[i].sequence}, expected ${i}`
      );
    }
  }

  const ranToCompletion = observedStepIds.length === canonicalSteps.length;
  for (let i = 0; i < observations.length; i++) {
    const isFinal = i === observations.length - 1;
    const status = observations[i].status;
    if (!isFinal || ranToCompletion) {
      if (status !== "observed") {
        return verdict(
          executionId,
          observedStepIds,
          canonicalSteps,
          false,
          `EXECUTION_LINEAGE_GAP: step '${observedStepIds[i]}' has status '${status}' but is not the step where the run stopped`
        );
      }
    } else if (status === "observed") {
      return verdict(
        executionId,
        observedStepIds,
        canonicalSteps,
        false,
        `EXECUTION_LINEAGE_GAP: the trace stops after step '${observedStepIds[i]}' without a failure status, but only ${observedStepIds.length} of ${canonicalSteps.length} canonical steps were observed`
      );
    }
  }

  return verdict(executionId, observedStepIds, canonicalSteps, true);
}

module.exports = { evaluateExecutionClosure, canonicalStepOrder, EXECUTION_VECTOR_PATH };
