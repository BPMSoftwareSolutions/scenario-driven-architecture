"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT, LANGUAGES_DIR } = require("./discovers-language-bindings");
const { validate } = require("./validates-schema-instance");

const CONFORMANCE_ROOT = path.join(REPO_ROOT, "conformance");
const CORPUS_EXECUTION_DIR = path.join(CONFORMANCE_ROOT, "corpus", "execution");
const EXPECTATIONS_EXECUTION_DIR = path.join(CONFORMANCE_ROOT, "expectations", "execution");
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

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/**
 * Enforces K006A/B/C/D/E mechanically:
 *
 * K006A/B — a canonical fixture and its canonical expectation are different
 * authority roles kept as separate documents on purpose (the given and the
 * then, independently authored and checked). Every file under
 * conformance/corpus/execution must validate as a
 * scenario-execution-vector-fixture; every file under
 * conformance/expectations/execution must validate as a
 * scenario-execution-vector-expectation. More corpus/expectation schema
 * pairs get added here as they're introduced later.
 *
 * K006C/D — a shared canonical fixture and a language-specific
 * implementation-conformance claim are different authority roles and must
 * not cross into each other's territory.
 *
 * K006E — the fixtureId/expectationId reference between a fixture and its
 * expectation is part of the proof lineage, not incidental metadata: it
 * must resolve in both directions, with no dangling or orphaned half.
 */
function evaluateWorkspacePlacement() {
  const violations = [];

  const fixtures = [];
  for (const file of walkJsonFiles(CORPUS_EXECUTION_DIR)) {
    const doc = readJson(file);
    const { valid, errors } = validate(doc, "scenario-execution-vector-fixture.schema.json");
    if (!valid) {
      violations.push({
        rule: "K006A",
        file,
        reason: `does not conform to scenario-execution-vector-fixture.schema.json: ${errors.map((e) => `${e.instancePath} ${e.message}`).join("; ")}`
      });
      continue;
    }
    fixtures.push({ file, doc });
  }

  const expectations = [];
  for (const file of walkJsonFiles(EXPECTATIONS_EXECUTION_DIR)) {
    const doc = readJson(file);
    const { valid, errors } = validate(doc, "scenario-execution-vector-expectation.schema.json");
    if (!valid) {
      violations.push({
        rule: "K006B",
        file,
        reason: `does not conform to scenario-execution-vector-expectation.schema.json: ${errors.map((e) => `${e.instancePath} ${e.message}`).join("; ")}`
      });
      continue;
    }
    expectations.push({ file, doc });
  }

  const expectationsById = new Map(expectations.map((e) => [e.doc.expectationId, e]));
  const fixturesById = new Map(fixtures.map((f) => [f.doc.fixtureId, f]));

  for (const { file, doc } of fixtures) {
    const expectation = expectationsById.get(doc.expectationId);
    if (!expectation) {
      violations.push({
        rule: "K006E",
        file,
        reason: `expectationId "${doc.expectationId}" does not resolve to any file under conformance/expectations/execution`
      });
    } else if (expectation.doc.fixtureId !== doc.fixtureId) {
      violations.push({
        rule: "K006E",
        file,
        reason: `expectation "${expectation.file}" back-references fixtureId "${expectation.doc.fixtureId}", expected "${doc.fixtureId}"`
      });
    }
  }

  for (const { file, doc } of expectations) {
    if (!fixturesById.has(doc.fixtureId)) {
      violations.push({
        rule: "K006E",
        file,
        reason: `fixtureId "${doc.fixtureId}" does not resolve to any file under conformance/corpus/execution`
      });
    }
  }

  const languageDirs = fs.existsSync(LANGUAGES_DIR)
    ? fs
        .readdirSync(LANGUAGES_DIR, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
    : [];

  for (const language of languageDirs) {
    const conformanceDir = path.join(LANGUAGES_DIR, language, "conformance");
    for (const file of walkJsonFiles(conformanceDir)) {
      const doc = readJson(file);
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
    const doc = readJson(file);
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
