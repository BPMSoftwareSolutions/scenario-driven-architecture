"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { validate } = require("./validates-schema-instance");
const { REPO_ROOT } = require("./discovers-language-bindings");

const SPECIFICATION_PATH = path.join(
  REPO_ROOT,
  "kernel",
  "specification",
  "scenario-kernel.specification.json"
);

/**
 * The kernel specification instance is the root of the whole admission
 * chain — everything else (schema family, execution vector, language
 * conformance) only means something if the specification it all traces back
 * to is itself admitted authority, not narrative prose sitting outside the
 * schema it's supposed to satisfy.
 */
function evaluateSpecificationConformance() {
  if (!fs.existsSync(SPECIFICATION_PATH)) {
    return {
      specificationPath: SPECIFICATION_PATH,
      found: false,
      valid: false,
      errors: ["kernel specification instance not found"]
    };
  }

  const instance = JSON.parse(fs.readFileSync(SPECIFICATION_PATH, "utf8"));
  const { valid, errors } = validate(instance, "scenario-kernel.schema.json");

  return {
    specificationPath: SPECIFICATION_PATH,
    found: true,
    valid,
    errors: valid ? [] : errors.map((e) => `${e.instancePath} ${e.message}`)
  };
}

module.exports = { evaluateSpecificationConformance, SPECIFICATION_PATH };
