"use strict";

const fs = require("node:fs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { validate } = require("../../conformance/validates-schema-instance");
const { LANGUAGES, OBSERVATION_PATH } = require("../observes-execution-vector-projection");
const { evaluateExecutionVectorProjection } = require("../evaluates-execution-vector-projection");

// Separate from tools/conformance/tests/ (test:kernel) and from
// tools/projection/tests/ (structural projection) — reached only via
// `npm run test:execution-projection`. Structural and execution-vector
// projection are kept as fully independent proof planes, each with its
// own observe step, so neither's directory scan accidentally runs the
// other without its own fresh observation.

test("an execution-vector projection observation has been recorded for this run", () => {
  assert.ok(
    fs.existsSync(OBSERVATION_PATH),
    "expected observes-execution-vector-projection.js to have run first"
  );
});

for (const language of Object.keys(LANGUAGES)) {
  test(`${language}: recorded execution-vector projection observation validates against its schema`, () => {
    const evaluation = evaluateExecutionVectorProjection(language);
    assert.ok(evaluation.observed, evaluation.reason);
    const { valid, errors } = validate(
      evaluation.result,
      "scenario-kernel-execution-vector-projection-conformance.schema.json"
    );
    assert.ok(valid, `${language} execution-vector projection-conformance result is invalid: ${JSON.stringify(errors)}`);
  });

  test(`${language}: the generated kernel reproduces the admitted kernel's behavior on the shared fixture corpus`, (t) => {
    const evaluation = evaluateExecutionVectorProjection(language);
    assert.ok(evaluation.observed, evaluation.reason);
    console.log(
      `  [${language}] toolchain=${evaluation.result.toolchainValidation.conforming} ` +
        `behavioral=${evaluation.result.behavioralValidation.conforming} ` +
        `(${evaluation.result.behavioralValidation.totalFixtures} fixtures)`
    );
    if (evaluation.result.disposition === "NOT_OBSERVABLE") {
      t.skip(evaluation.result.toolchainValidation.reason);
      return;
    }
    assert.strictEqual(
      evaluation.conforming,
      true,
      `${language} execution-vector projection conformance failed: ${JSON.stringify(evaluation.result, null, 2)}`
    );
  });
}
