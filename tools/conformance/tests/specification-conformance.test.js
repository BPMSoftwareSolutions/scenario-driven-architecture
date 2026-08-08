"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateSpecificationConformance } = require("../evaluates-specification-conformance");

test("the canonical kernel specification instance is admitted authority (validates against scenario-kernel.schema.json)", () => {
  const result = evaluateSpecificationConformance();
  assert.ok(result.found, `kernel specification instance not found at ${result.specificationPath}`);
  assert.ok(
    result.valid,
    `KERNEL_SPECIFICATION_NOT_ADMITTED: ${result.specificationPath} does not conform to scenario-kernel.schema.json: ${JSON.stringify(result.errors)}`
  );
});
