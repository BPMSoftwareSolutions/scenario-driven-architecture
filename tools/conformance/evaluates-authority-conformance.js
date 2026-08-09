"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { validate, errorsWithinScope } = require("./validates-schema-instance");
const { conformanceManifestPath } = require("./evaluates-shape-conformance");
const { REPO_ROOT } = require("./discovers-language-bindings");
const { inspectAuthoritySource } = require("./inspects-authority-source");

const SCOPE = ["/dataAuthority"];

const AUTHORITY_PATH = path.join(
  REPO_ROOT,
  "kernel",
  "contracts",
  "execution",
  "scenario-kernel-data-authority.json"
);

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

function assertionKey(assertion) {
  return JSON.stringify(canonical(assertion));
}

/** Authority conformance requires the exact canonical assertion set and
 * evidence that the admitted source actually consumes those authorities. */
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
  const assertions = manifest.dataAuthority || [];
  const expectedAssertions = JSON.parse(fs.readFileSync(AUTHORITY_PATH, "utf8")).assertions;
  const actualKeys = new Set(assertions.map(assertionKey));
  const expectedKeys = new Set(expectedAssertions.map(assertionKey));
  const missingAssertions = expectedAssertions.filter((assertion) => !actualKeys.has(assertionKey(assertion)));
  const unexpectedAssertions = assertions.filter((assertion) => !expectedKeys.has(assertionKey(assertion)));
  const assertionSetConforming = missingAssertions.length === 0 && unexpectedAssertions.length === 0;
  const sourceInspection = inspectAuthoritySource(language, manifest);

  return {
    language,
    manifestPath,
    manifestFound: true,
    manifestValid,
    assertionCount: assertions.length,
    canonicalAssertionCount: expectedAssertions.length,
    assertionSetConforming,
    missingAssertions,
    unexpectedAssertions,
    sourceInspection,
    conforming: manifestValid && assertionSetConforming && sourceInspection.conforming
  };
}

module.exports = { evaluateAuthorityConformance, AUTHORITY_PATH, assertionKey };
