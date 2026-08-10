"use strict";

const fs = require("node:fs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { validate } = require("../../conformance/validates-schema-instance");
const { LANGUAGES, OBSERVATION_PATH } = require("../observes-projection-conformance");
const { evaluateProjectionConformance } = require("../evaluates-projection-conformance");
const { validateOutputIsolation } = require("../validates-output-isolation");

// Deliberately separate from tools/conformance/tests/ (test:kernel) — see
// observes-projection-conformance.js's own doc comment for why projection
// conformance does not gate kernel admission. This suite is reached only
// via `npm run test:projection`, never `npm test`.

test("no language declares overlapping structural/execution-vector projection output directories", () => {
  const { valid, conflicts } = validateOutputIsolation();
  assert.ok(valid, `output directory conflicts found: ${JSON.stringify(conflicts, null, 2)}`);
});

test("the projection profile for every language validates against its schema", () => {
  for (const [language, spec] of Object.entries(LANGUAGES)) {
    const profile = JSON.parse(fs.readFileSync(spec.profilePath, "utf8"));
    const { valid, errors } = validate(profile, "scenario-kernel-language-projection-profile.schema.json");
    assert.ok(valid, `${language} projection profile is invalid: ${JSON.stringify(errors)}`);
  }
});

test("a projection observation has been recorded for this run", () => {
  assert.ok(
    fs.existsSync(OBSERVATION_PATH),
    "expected observes-projection-conformance.js to have run before this test (see package.json's test:projection script)"
  );
});

for (const language of Object.keys(LANGUAGES)) {
  test(`${language}: recorded projection observation validates against its schema`, () => {
    const evaluation = evaluateProjectionConformance(language);
    assert.ok(evaluation.observed, evaluation.reason);
    const { valid, errors } = validate(evaluation.result, "scenario-kernel-projection-conformance.schema.json");
    assert.ok(valid, `${language} projection-conformance result is invalid: ${JSON.stringify(errors)}`);
  });

  test(`${language}: structural projection reproduces the admitted hand-written shape`, (t) => {
    const evaluation = evaluateProjectionConformance(language);
    assert.ok(evaluation.observed, evaluation.reason);
    console.log(
      `  [${language}] structural=${evaluation.result.structuralComparison.matched}/${evaluation.result.structuralComparison.totalTypes} ` +
        `toolchain=${evaluation.result.toolchainValidation.conforming}`
    );
    if (evaluation.result.disposition === "NOT_OBSERVABLE") {
      t.skip(evaluation.result.toolchainValidation.reason);
      return;
    }
    assert.strictEqual(
      evaluation.conforming,
      true,
      `${language} projection conformance failed: ${JSON.stringify(evaluation.result, null, 2)}`
    );
  });
}
