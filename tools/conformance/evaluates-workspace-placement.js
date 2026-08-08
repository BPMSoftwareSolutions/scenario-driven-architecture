"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT, LANGUAGES_DIR } = require("./discovers-language-bindings");

const CONFORMANCE_ROOT = path.join(REPO_ROOT, "conformance");
const IMPLEMENTATION_CONFORMANCE_TYPE = "scenario-kernel-implementation-conformance.v1";

function walkJsonFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkJsonFiles(full));
    else if (entry.name.endsWith(".json")) out.push(full);
  }
  return out;
}

/**
 * Enforces K006C/K006D mechanically: a shared canonical fixture and a
 * language-specific implementation-conformance claim are different
 * authority roles and must not cross into each other's territory.
 *
 * K006A/K006B (canonical fixtures live under /conformance/corpus, canonical
 * expectations live under /conformance) are declared governance rules but
 * not yet mechanically checked here — /conformance/corpus and
 * /conformance/expectations are still empty, and there's no canonical
 * fixture schema yet to recognize one by shape rather than by location
 * alone. Checking "is this file physically under the right directory" would
 * be true by construction and prove nothing; this only checks the one
 * cross-boundary mistake that's actually possible today — a
 * conformanceType claim landing on the wrong side of the /conformance vs
 * /languages/{language}/conformance line.
 */
function evaluateWorkspacePlacement() {
  const violations = [];

  const languageDirs = fs.existsSync(LANGUAGES_DIR)
    ? fs
        .readdirSync(LANGUAGES_DIR, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
    : [];

  for (const language of languageDirs) {
    const conformanceDir = path.join(LANGUAGES_DIR, language, "conformance");
    for (const file of walkJsonFiles(conformanceDir)) {
      const doc = JSON.parse(fs.readFileSync(file, "utf8"));
      if (doc.conformanceType !== IMPLEMENTATION_CONFORMANCE_TYPE) {
        violations.push({
          rule: "K006C",
          file,
          reason: `expected conformanceType "${IMPLEMENTATION_CONFORMANCE_TYPE}", found ${JSON.stringify(doc.conformanceType)}`
        });
      }
    }
  }

  for (const file of walkJsonFiles(CONFORMANCE_ROOT)) {
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    if (doc.conformanceType === IMPLEMENTATION_CONFORMANCE_TYPE) {
      violations.push({
        rule: "K006D",
        file,
        reason: "a language-specific implementation-conformance claim must not live under the shared /conformance tree"
      });
    }
  }

  return { violations, conforming: violations.length === 0 };
}

module.exports = { evaluateWorkspacePlacement };
