"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("./discovers-language-bindings");
const { validate, SCHEMAS_DIR } = require("./validates-schema-instance");

const KERNEL_SCHEMA_PATH = path.join(SCHEMAS_DIR, "scenario-kernel.schema.json");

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
  const { valid, errors } = validate(manifest, "scenario-kernel-implementation-conformance.schema.json");
  const declaredIds = new Set((manifest.semanticObjects || []).map((o) => o.objectId));

  const objects = canonical.map((objectId) => ({
    objectId,
    status: declaredIds.has(objectId) ? "PASS" : "MISSING"
  }));

  return {
    language,
    manifestPath,
    manifestFound: true,
    manifestValid: valid,
    errors: valid ? [] : errors.map((e) => `${e.instancePath} ${e.message}`),
    objects,
    conforming: valid && objects.every((o) => o.status === "PASS")
  };
}

module.exports = { evaluateShapeConformance, canonicalObjectIds, conformanceManifestPath };
