"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("./discovers-language-bindings");

const CORPUS_EXECUTION_DIR = path.join(REPO_ROOT, "conformance", "corpus", "execution");

function canonicalFixtures() {
  return fs
    .readdirSync(CORPUS_EXECUTION_DIR)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => {
      const doc = JSON.parse(fs.readFileSync(path.join(CORPUS_EXECUTION_DIR, f), "utf8"));
      return { fixtureId: doc.fixtureId, label: f.replace(/\.json$/, "") };
    });
}

/**
 * Derived reporting only — this does not gate admission; each language is
 * still independently admitted by evaluateAdmission. Per-fixture
 * granularity here is only as precise as each language's AGGREGATE
 * behavioral result actually supports:
 *
 *   - a language whose overall behavioral run passed (conforming === true)
 *     necessarily passed every one of its fixtures individually — that's a
 *     valid deduction from the aggregate count, not a guess, so it's
 *     reported as PASS per fixture.
 *   - a language whose run failed or hasn't run doesn't tell us WHICH
 *     fixture(s) broke — that needs each runner to emit a structured
 *     per-fixture result artifact, which doesn't exist yet (see
 *     evaluates-behavioral-conformance.js's stdout-parsing caveat). Rather
 *     than fabricate a specific row, those cells are UNVERIFIED/NOT_READY.
 */
function evaluateCrossLanguageConformance(admissionResults) {
  const fixtures = canonicalFixtures();
  const languages = admissionResults.map((r) => r.language);

  const rows = fixtures.map(({ fixtureId, label }) => {
    const perLanguage = {};
    for (const result of admissionResults) {
      const behavioral = result.details.behavioral;
      if (!behavioral.ran) {
        perLanguage[result.language] = "NOT_READY";
      } else if (behavioral.conforming) {
        perLanguage[result.language] = "PASS";
      } else {
        perLanguage[result.language] = "UNVERIFIED";
      }
    }
    return { fixtureId, label, perLanguage };
  });

  const equivalentCount = rows.filter((row) => languages.every((lang) => row.perLanguage[lang] === "PASS")).length;

  return { languages, rows, equivalentCount, totalFixtures: rows.length };
}

module.exports = { evaluateCrossLanguageConformance };
