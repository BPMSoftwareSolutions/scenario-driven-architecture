"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateWorkspacePlacement } = require("../evaluates-workspace-placement");

test("shared fixtures and language-specific conformance claims stay on their governed side of the boundary (K006C/K006D)", () => {
  const { violations } = evaluateWorkspacePlacement();
  for (const v of violations) {
    console.log(`  [${v.rule}] ${v.file}: ${v.reason}`);
  }
  assert.deepStrictEqual(violations, []);
});
