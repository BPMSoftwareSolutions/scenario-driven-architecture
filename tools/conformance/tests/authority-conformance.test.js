"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateObligations } = require("../evaluates-language-obligations");
const { evaluateAuthorityConformance } = require("../evaluates-authority-conformance");

const activeObligations = evaluateObligations().filter((o) => o.isActiveObligation);

test("at least one active language obligation exists to evaluate", () => {
  assert.ok(activeObligations.length > 0, "expected at least one active (non-DECLARED) language obligation");
});

for (const obligation of activeObligations) {
  test(`${obligation.language}: at least one data-authority assertion is declared`, () => {
    const result = evaluateAuthorityConformance(obligation);
    console.log(`  [${obligation.language}] dataAuthority assertions declared: ${result.assertionCount}`);
    assert.ok(
      result.conforming,
      `${obligation.language} declares ${result.assertionCount} data-authority assertions; needs >= 1`
    );
  });
}
