"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateObligations } = require("../evaluates-language-obligations");
const { determineImplementationOrigin } = require("../../projection/determines-implementation-origin");

// Mirrors admission.test.js's ADMITTED_LANGUAGES pattern: languages whose
// ADMITTED embodiment is known, verified hand-written source get a pinned
// expectation here. That is a fact about today's admitted embodiments,
// not a permanent architectural commitment — the day a language's
// admitted semanticObjects genuinely point at generated/ output, this
// list is exactly what should change, deliberately, in the same commit.
const EXPECTED_ORIGIN = {
  csharp: "HAND_AUTHORED",
  node: "HAND_AUTHORED",
  python: "HAND_AUTHORED"
};

const activeObligations = evaluateObligations().filter((o) => o.isActiveObligation);

test("at least one active language obligation exists to evaluate", () => {
  assert.ok(activeObligations.length > 0, "expected at least one active (non-DECLARED) language obligation");
});

for (const obligation of activeObligations) {
  test(`${obligation.language}: implementation origin is computed from real sourceRefs, not asserted`, () => {
    const result = determineImplementationOrigin(obligation);
    console.log(`  [${obligation.language}] origin=${result.origin}`);

    assert.ok(
      ["HAND_AUTHORED", "PROJECTED", "MIXED", "UNKNOWN"].includes(result.origin),
      `unexpected origin value: ${result.origin}`
    );

    const expected = EXPECTED_ORIGIN[obligation.language];
    if (!expected) return;
    assert.strictEqual(result.origin, expected, `expected ${obligation.language} origin to still be ${expected}`);
  });
}
