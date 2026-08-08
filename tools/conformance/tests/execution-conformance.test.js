"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateObligations } = require("../evaluates-language-obligations");
const { evaluateExecutionConformance } = require("../evaluates-execution-conformance");

const activeObligations = evaluateObligations().filter((o) => o.isActiveObligation);

test("at least one active language obligation exists to evaluate", () => {
  assert.ok(activeObligations.length > 0, "expected at least one active (non-DECLARED) language obligation");
});

for (const obligation of activeObligations) {
  test(`${obligation.language}: every canonical execution-vector step is embodied`, () => {
    const result = evaluateExecutionConformance(obligation);
    const missing = result.steps.filter((s) => s.status === "MISSING").map((s) => s.stepId);
    if (missing.length > 0) {
      console.log(`  [${obligation.language}] MISSING execution steps: ${missing.join(", ")}`);
    }
    assert.deepStrictEqual(missing, [], `${obligation.language} has not embodied steps: ${missing.join(", ")}`);
  });
}
