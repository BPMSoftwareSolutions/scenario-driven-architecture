"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("./discovers-language-bindings");
const { validate, errorsWithinScope } = require("./validates-schema-instance");
const { conformanceManifestPath } = require("./evaluates-shape-conformance");

const EXECUTION_VECTOR_PATH = path.join(
  REPO_ROOT,
  "kernel",
  "contracts",
  "execution",
  "scenario-kernel-execution-vector.json"
);
const SCOPE = ["/executionStepEmbodiments"];

function canonicalStepIds() {
  const vector = JSON.parse(fs.readFileSync(EXECUTION_VECTOR_PATH, "utf8"));
  return vector.steps.map((step) => step.stepId);
}

/**
 * Diffs a language's declared executionStepEmbodiments against the one
 * admitted execution vector's steps. Mirrors evaluateShapeConformance's
 * structure — same missing-manifest-means-all-MISSING behavior, and the
 * same scoping: validity here only considers errors within
 * executionStepEmbodiments, so an empty dataAuthority (or an incomplete
 * semanticObjects) elsewhere in the same document can't hold this tier back.
 */
function evaluateExecutionConformance(obligation) {
  const { language, binding } = obligation;
  const manifestPath = conformanceManifestPath(language, binding);
  const canonical = canonicalStepIds();

  if (!fs.existsSync(manifestPath)) {
    return {
      language,
      manifestPath,
      manifestFound: false,
      steps: canonical.map((stepId) => ({ stepId, status: "MISSING" })),
      conforming: false
    };
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const { errors: allErrors } = validate(manifest, "scenario-kernel-implementation-conformance.schema.json");
  const manifestValid = errorsWithinScope(allErrors, SCOPE).length === 0;
  const declaredIds = new Set((manifest.executionStepEmbodiments || []).map((s) => s.stepId));

  const steps = canonical.map((stepId) => ({
    stepId,
    status: declaredIds.has(stepId) ? "PASS" : "MISSING"
  }));

  return {
    language,
    manifestPath,
    manifestFound: true,
    manifestValid,
    steps,
    conforming: manifestValid && steps.every((s) => s.status === "PASS")
  };
}

module.exports = { evaluateExecutionConformance, canonicalStepIds };
