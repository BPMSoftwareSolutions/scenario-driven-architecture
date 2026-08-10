"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateObligations } = require("../evaluates-language-obligations");
const { determineImplementationOrigin } = require("../../../artifacts/tools/dist/adapters/projection/determines-implementation-origin.cjs");

// Mirrors admission.test.js's ADMITTED_LANGUAGES pattern: languages whose
// ADMITTED embodiment origin is known get a pinned expectation here. That
// is a fact about today's admitted embodiments, not a permanent
// architectural commitment — updated to PROJECTED for all three
// languages after each was promoted via
// promotes-structural-implementation.js (structural contract models
// only; the execution vector and adapters remain hand-authored).
const EXPECTED_ORIGIN = {
  csharp: "PROJECTED",
  go: "PROJECTED",
  java: "PROJECTED",
  node: "PROJECTED",
  python: "PROJECTED"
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
