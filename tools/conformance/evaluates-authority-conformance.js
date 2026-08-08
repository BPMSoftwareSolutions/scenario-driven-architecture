"use strict";

const fs = require("node:fs");
const { validate } = require("./validates-schema-instance");
const { conformanceManifestPath } = require("./evaluates-shape-conformance");

/**
 * Kickoff-scope authority conformance: passes only if the manifest is
 * schema-valid and declares at least one dataAuthority assertion. Does NOT
 * (yet) check assertions against a canonical minimum checklist of which
 * runtime values must be tracked — the kernel doesn't declare one yet.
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
  const { valid } = validate(manifest, "scenario-kernel-implementation-conformance.schema.json");
  const assertionCount = (manifest.dataAuthority || []).length;

  return {
    language,
    manifestPath,
    manifestFound: true,
    manifestValid: valid,
    assertionCount,
    conforming: valid && assertionCount >= 1
  };
}

module.exports = { evaluateAuthorityConformance };
