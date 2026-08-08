"use strict";

const fs = require("node:fs");
const path = require("node:path");
const Ajv2020 = require("ajv/dist/2020");

const SCHEMAS_DIR = path.resolve(__dirname, "..", "..", "kernel", "schemas");

let ajvInstance = null;

/**
 * Every $ref in the kernel schema family is a bare relative filename
 * (e.g. "semantic-primitives.schema.json#/$defs/semanticId"), but each
 * schema's own $id embeds a differing ".v1." infix
 * (e.g. scenario.schema.json's $id ends in ".../scenario.v1.schema.json").
 * Left alone, ajv resolves a relative $ref against the *referencing*
 * schema's $id via standard URI-relative resolution, which would look for
 * ".../semantic-primitives.schema.json" (no ".v1.") and never find the
 * registered ".../semantic-primitives.v1.schema.json" — every cross-file
 * $ref in the family would fail to resolve.
 *
 * Overriding $id to the bare filename before registering makes the
 * family's own filename-based $ref convention *be* the URI space ajv
 * resolves against, matching how the plain-Node $ref-walker used earlier
 * this session already resolves the same files. Verified against all 16
 * schemas (including the cross-schema objectId/stepId pointers) before
 * wiring this in.
 */
function createValidator() {
  if (ajvInstance) return ajvInstance;

  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const files = listSchemaFiles();

  for (const file of files) {
    const schema = JSON.parse(fs.readFileSync(path.join(SCHEMAS_DIR, file), "utf8"));
    schema.$id = file;
    ajv.addSchema(schema, file);
  }

  ajvInstance = ajv;
  return ajv;
}

function listSchemaFiles() {
  return fs.readdirSync(SCHEMAS_DIR).filter((f) => f.endsWith(".schema.json"));
}

function validate(instance, schemaFilename) {
  const ajv = createValidator();
  const validateFn = ajv.getSchema(schemaFilename);
  if (!validateFn) {
    throw new Error(`Unknown schema: ${schemaFilename}`);
  }
  const valid = validateFn(instance);
  return { valid, errors: valid ? [] : (validateFn.errors || []) };
}

function matchesScope(instancePath, prefixes) {
  return prefixes.some((p) => instancePath === p || instancePath.startsWith(p + "/"));
}

/**
 * A single document can carry multiple independent proof obligations (e.g.
 * the implementation-conformance manifest bundles semanticObjects,
 * executionStepEmbodiments, and dataAuthority under one schema). Whole-
 * document validity conflates them — this narrows a validate() error list
 * to just the errors whose instancePath falls under the given top-level
 * property prefixes, so one tier's incompleteness doesn't mask another
 * tier's genuine progress.
 */
function errorsWithinScope(errors, prefixes) {
  return errors.filter((e) => matchesScope(e.instancePath, prefixes));
}

/**
 * The inverse: errors that fall outside the given prefixes — used to ask
 * "is everything other than these known-incomplete arrays sound," e.g. a
 * document's identity/header fields, independent of whether its content
 * arrays are fully populated yet.
 */
function errorsOutsideScope(errors, prefixes) {
  return errors.filter((e) => !matchesScope(e.instancePath, prefixes));
}

module.exports = {
  createValidator,
  validate,
  listSchemaFiles,
  errorsWithinScope,
  errorsOutsideScope,
  SCHEMAS_DIR
};
