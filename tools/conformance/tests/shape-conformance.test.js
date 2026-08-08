"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateObligations } = require("../evaluates-language-obligations");
const { evaluateShapeConformance } = require("../evaluates-shape-conformance");

const activeObligations = evaluateObligations().filter((o) => o.isActiveObligation);

test("at least one active language obligation exists to evaluate", () => {
  assert.ok(activeObligations.length > 0, "expected at least one active (non-DECLARED) language obligation");
});

for (const obligation of activeObligations) {
  test(`${obligation.language}: every canonical semantic object is embodied`, () => {
    const result = evaluateShapeConformance(obligation);
    const missing = result.objects.filter((o) => o.status === "MISSING").map((o) => o.objectId);
    if (missing.length > 0) {
      console.log(`  [${obligation.language}] MISSING semantic objects: ${missing.join(", ")}`);
    }
    assert.strictEqual(
      result.manifestValid,
      true,
      `conformance manifest invalid or missing: ${JSON.stringify(result.errors)}`
    );
    assert.deepStrictEqual(missing, [], `${obligation.language} has not embodied: ${missing.join(", ")}`);
  });
}
