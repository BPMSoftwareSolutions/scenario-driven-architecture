"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { listSchemaFiles, createValidator, validate } = require("./validates-schema-instance");
const { REPO_ROOT } = require("./discovers-language-bindings");

const EXECUTION_VECTOR_PATH = path.join(
  REPO_ROOT,
  "kernel",
  "contracts",
  "execution",
  "scenario-kernel-execution-vector.json"
);

/**
 * The canonical nouns: does the schema family itself compile and does
 * every cross-file $ref resolve.
 */
function evaluateSchemaFamilyIntegrity() {
  const ajv = createValidator();
  const files = listSchemaFiles();
  const unresolved = files.filter((file) => !ajv.getSchema(file));
  return { files, unresolved, valid: unresolved.length === 0 };
}

/**
 * The canonical verb: does the one admitted execution vector instance
 * validate against its schema.
 */
function evaluateExecutionVectorAdmission() {
  if (!fs.existsSync(EXECUTION_VECTOR_PATH)) {
    return {
      executionVectorPath: EXECUTION_VECTOR_PATH,
      found: false,
      valid: false,
      errors: ["execution vector instance not found"]
    };
  }

  const instance = JSON.parse(fs.readFileSync(EXECUTION_VECTOR_PATH, "utf8"));
  const { valid, errors } = validate(instance, "scenario-kernel-execution-vector.schema.json");

  return {
    executionVectorPath: EXECUTION_VECTOR_PATH,
    found: true,
    valid,
    errors: valid ? [] : errors.map((e) => `${e.instancePath} ${e.message}`)
  };
}

module.exports = { evaluateSchemaFamilyIntegrity, evaluateExecutionVectorAdmission, EXECUTION_VECTOR_PATH };
