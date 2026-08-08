"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { listSchemaFiles, validate, createValidator } = require("../validates-schema-instance");
const { discoverLanguageBindings, REPO_ROOT } = require("../discovers-language-bindings");

test("every kernel schema compiles and its $refs resolve", () => {
  const ajv = createValidator();
  for (const file of listSchemaFiles()) {
    const validateFn = ajv.getSchema(file);
    assert.ok(validateFn, `${file} did not register with the validator`);
  }
});

test("the admitted execution vector instance validates against its schema", () => {
  const vectorPath = path.join(
    REPO_ROOT,
    "kernel",
    "contracts",
    "execution",
    "scenario-kernel-execution-vector.json"
  );
  const instance = JSON.parse(fs.readFileSync(vectorPath, "utf8"));
  const { valid, errors } = validate(instance, "scenario-kernel-execution-vector.schema.json");
  assert.ok(valid, `execution vector instance invalid: ${JSON.stringify(errors)}`);
});

test("every discovered language binding manifest validates against language-binding.schema.json", () => {
  const bindings = discoverLanguageBindings();
  assert.ok(bindings.length > 0, "expected at least one language binding to be discovered");
  for (const { language, binding, bindingPath } of bindings) {
    const { valid, errors } = validate(binding, "language-binding.schema.json");
    assert.ok(valid, `${language} binding (${bindingPath}) invalid: ${JSON.stringify(errors)}`);
  }
});
