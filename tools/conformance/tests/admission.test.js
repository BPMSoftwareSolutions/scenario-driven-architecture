"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateObligations } = require("../evaluates-language-obligations");
const { evaluateAdmission } = require("../evaluates-admission");

// Languages that have reached full admission — this is where the strict
// end-state assertions below apply. A newly-active language (freshly
// flipped from DECLARED, nothing built yet) is expected to be BLOCKED on
// almost everything; that's correct RED, not a regression, so it isn't
// held to this list's standard until it actually earns it.
const ADMITTED_LANGUAGES = ["csharp", "go", "java", "node", "python"];

const activeObligations = evaluateObligations().filter((o) => o.isActiveObligation);

test("at least one active language obligation exists to evaluate", () => {
  assert.ok(activeObligations.length > 0, "expected at least one active (non-DECLARED) language obligation");
});

for (const obligation of activeObligations) {
  test(`${obligation.language}: admission verdict is deterministic and fully explained`, (t) => {
    const result = evaluateAdmission(obligation);
    console.log(
      `  [${obligation.language}] admissionDisposition=${result.admissionDisposition} ` +
        `blocking=${result.blockingObligations.join(", ") || "none"} ` +
        `notReady=${result.notReadyObligations.join(", ") || "none"}`
    );

    assert.strictEqual(result.evaluationDisposition, "COMPLETE");

    if (!ADMITTED_LANGUAGES.includes(obligation.language)) {
      // Not yet earned a pinned end-state — this test only confirms the
      // admission machinery itself produced a complete, well-formed
      // verdict for it. See shape/execution/authority/behavioral.test.js
      // for the per-tier RED signals actually driving this language's
      // closure, turn by turn.
      return;
    }

    // Everything upstream of behavioral conformance must never be
    // blocking, regardless of whether the behavioral toolchain happens to
    // be available on this machine. execution-closure is derived from the
    // exact same behavioral observation (see evaluates-execution-
    // closure.js) and so shares its environment dependency.
    assert.deepStrictEqual(
      result.blockingObligations.filter((id) => id !== "behavioral-conformance" && id !== "execution-closure"),
      []
    );

    if (!result.details.behavioral.ran) {
      // Toolchain unavailable (e.g. dotnet not on PATH) is an environment
      // gap, not a code defect — skip the strict end-state assertion
      // rather than fail the suite for a reason unrelated to the code.
      t.skip(result.details.behavioral.reason || "behavioral toolchain unavailable");
      return;
    }

    // Fully proven end to end: workspace, canonical authority, language
    // declaration, shape, execution, authority, and now behavioral are all
    // GREEN. This assertion is meant to break the moment any obligation
    // regresses, forcing a deliberate look here rather than a silent
    // pass/fail flip.
    assert.strictEqual(result.admissionDisposition, "ADMITTED");
    assert.deepStrictEqual(result.blockingObligations, []);
    assert.deepStrictEqual(result.notReadyObligations, []);
  });
}
