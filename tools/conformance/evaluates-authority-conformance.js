"use strict";

const fs = require("node:fs");
const { validate, errorsWithinScope } = require("./validates-schema-instance");
const { conformanceManifestPath } = require("./evaluates-shape-conformance");

const SCOPE = ["/dataAuthority"];

/**
 * Kickoff-scope authority conformance: passes only if dataAuthority itself
 * is schema-valid and declares at least one assertion. Scoped the same way
 * as shape/execution — an incomplete semanticObjects or
 * executionStepEmbodiments elsewhere in the document doesn't hold this tier
 * back. Does NOT (yet) check assertions against a canonical minimum
 * checklist of which runtime values must be tracked — the kernel doesn't
 * declare one yet.
 */
function evaluateAuthorityConformance(obligation) {
  const { language, binding } = obligation;
  const manifestPath = conformanceManifestPath(language, binding);

  if (!fs.existsSync(manifestPath)) {
    return {
      language,
      manifestPath,
      manifestFound: false,
      assertionCount: 0,
      conforming: false
    };
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const { errors: allErrors } = validate(manifest, "scenario-kernel-implementation-conformance.schema.json");
  const manifestValid = errorsWithinScope(allErrors, SCOPE).length === 0;
  const assertionCount = (manifest.dataAuthority || []).length;

  return {
    language,
    manifestPath,
    manifestFound: true,
    manifestValid,
    assertionCount,
    conforming: manifestValid && assertionCount >= 1
  };
}

module.exports = { evaluateAuthorityConformance };
