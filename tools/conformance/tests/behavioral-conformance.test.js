"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateObligations } = require("../evaluates-language-obligations");
const { evaluateBehavioralConformance } = require("../evaluates-behavioral-conformance");

const activeObligations = evaluateObligations().filter((o) => o.isActiveObligation);

test("at least one active language obligation exists to evaluate", () => {
  assert.ok(activeObligations.length > 0, "expected at least one active (non-DECLARED) language obligation");
});

for (const obligation of activeObligations) {
  test(`${obligation.language}: shared behavioral corpus passes through the real kernel`, (t) => {
    const result = evaluateBehavioralConformance(obligation);
    console.log(
      `  [${obligation.language}] ran=${result.ran} conforming=${result.conforming} ` +
        `${result.summary || result.reason || ""}`
    );

    if (!result.ran) {
      // An environment gap (toolchain unavailable, no runner wired for
      // this language yet) is not a code defect — skip rather than fail,
      // so this doesn't break the suite on a machine without the
      // language's toolchain installed.
      t.skip(result.reason || "behavioral conformance could not be run");
      return;
    }

    assert.ok(
      result.conforming,
      `${obligation.language} behavioral conformance run failed (exit code ${result.exitCode}): ${result.summary || ""}`
    );
  });
}
