"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateObligations } = require("../evaluates-language-obligations");
const { evaluateAdmission } = require("../evaluates-admission");

const activeObligations = evaluateObligations().filter((o) => o.isActiveObligation);

test("at least one active language obligation exists to evaluate", () => {
  assert.ok(activeObligations.length > 0, "expected at least one active (non-DECLARED) language obligation");
});

for (const obligation of activeObligations) {
  test(`${obligation.language}: admission verdict is deterministic and fully explained`, () => {
    const result = evaluateAdmission(obligation);
    console.log(
      `  [${obligation.language}] admissionDisposition=${result.admissionDisposition} ` +
        `blocking=${result.blockingObligations.join(", ") || "none"} ` +
        `notReady=${result.notReadyObligations.join(", ") || "none"}`
    );

    assert.strictEqual(result.evaluationDisposition, "COMPLETE");

    // Documents today's known-incomplete state on purpose: this assertion
    // is meant to break the moment csharp closes one of these obligations,
    // forcing a deliberate update here rather than a silent pass/fail flip.
    assert.strictEqual(result.admissionDisposition, "BLOCKED");
    assert.deepStrictEqual(result.blockingObligations, [
      "conformance-claim",
      "shape-conformance",
      "execution-conformance",
      "authority-conformance"
    ]);
    assert.deepStrictEqual(result.notReadyObligations, ["behavioral-conformance"]);
  });
}
