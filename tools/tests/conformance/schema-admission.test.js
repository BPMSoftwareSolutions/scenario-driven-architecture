"use strict";

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { AjvSchemaAdmission } = require("../../../artifacts/tools/dist/adapters/contracts/ajv-schema-admission.cjs");

const REPO_ROOT = path.resolve(__dirname, "../../..");
const admission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel", "schemas"));

test("every kernel schema compiles and all references resolve", () => {
  assert.ok(admission.listSchemaFiles().length > 0);
  assert.deepEqual(admission.unresolvedSchemaFiles(), []);
});

test("the canonical execution vector is schema-admitted", () => {
  const instance = JSON.parse(fs.readFileSync(path.join(
    REPO_ROOT,
    "kernel",
    "contracts",
    "execution",
    "scenario-kernel-execution-vector.json"
  ), "utf8"));
  const result = admission.validate(instance, "scenario-kernel-execution-vector.schema.json");
  assert.equal(result.valid, true, JSON.stringify(result.errors, null, 2));
});

test("every language binding is schema-admitted", () => {
  const languagesRoot = path.join(REPO_ROOT, "languages");
  const bindingPaths = fs.readdirSync(languagesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(languagesRoot, entry.name, "binding", `scenario-kernel-${entry.name}.binding.json`))
    .filter((bindingPath) => fs.existsSync(bindingPath));
  assert.ok(bindingPaths.length > 0);
  for (const bindingPath of bindingPaths) {
    const binding = JSON.parse(fs.readFileSync(bindingPath, "utf8"));
    const result = admission.validate(binding, "language-binding.schema.json");
    assert.equal(result.valid, true, `${bindingPath}: ${JSON.stringify(result.errors)}`);
  }
});
