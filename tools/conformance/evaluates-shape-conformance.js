"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("./discovers-language-bindings");
const { validate, errorsWithinScope, SCHEMAS_DIR } = require("./validates-schema-instance");

const KERNEL_SCHEMA_PATH = path.join(SCHEMAS_DIR, "scenario-kernel.schema.json");
const SCOPE = ["/semanticObjects"];

function canonicalObjectIds() {
  const kernelSchema = JSON.parse(fs.readFileSync(KERNEL_SCHEMA_PATH, "utf8"));
  return kernelSchema.properties.objects.items.enum;
}

function conformanceManifestPath(language, binding) {
  return path.join(
    REPO_ROOT,
    "languages",
    language,
    "conformance",
    `${binding.implementationId}.conformance.json`
  );
}

/**
 * Diffs a language's declared semanticObjects against the kernel's full
 * canonical object vocabulary (read straight from scenario-kernel.schema.json
 * rather than duplicated here). A missing manifest is treated the same as an
 * empty one: every canonical object is MISSING.
 *
 * Validity here is scoped to the semanticObjects array alone — a manifest
 * whose executionStepEmbodiments or dataAuthority arrays are still empty
 * must not block Shape Conformance from going PASS once semanticObjects
 * itself is genuinely complete. Whole-document validity is a different,
 * separate question (see evaluates-language-declaration.js).
 */
function evaluateShapeConformance(obligation) {
  const { language, binding } = obligation;
  const manifestPath = conformanceManifestPath(language, binding);
  const canonical = canonicalObjectIds();

  if (!fs.existsSync(manifestPath)) {
    return {
      language,
      manifestPath,
      manifestFound: false,
      manifestValid: false,
      errors: [`conformance manifest not found at ${manifestPath}`],
      objects: canonical.map((objectId) => ({ objectId, status: "MISSING" })),
      conforming: false
    };
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const { errors: allErrors } = validate(manifest, "scenario-kernel-implementation-conformance.schema.json");
  const scopedErrors = errorsWithinScope(allErrors, SCOPE);
  const manifestValid = scopedErrors.length === 0;
  const declaredIds = new Set((manifest.semanticObjects || []).map((o) => o.objectId));

  const objects = canonical.map((objectId) => ({
    objectId,
    status: declaredIds.has(objectId) ? "PASS" : "MISSING"
  }));

  return {
    language,
    manifestPath,
    manifestFound: true,
    manifestValid,
    errors: manifestValid ? [] : scopedErrors.map((e) => `${e.instancePath} ${e.message}`),
    objects,
    conforming: manifestValid && objects.every((o) => o.status === "PASS")
  };
}

module.exports = { evaluateShapeConformance, canonicalObjectIds, conformanceManifestPath };
