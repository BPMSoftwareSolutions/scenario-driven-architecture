"use strict";

const fs = require("node:fs");
const path = require("node:path");

// Illustrative of "any external consumer's domain," not just the one
// named when this toolchain was commissioned — Agentic Tailored Resume's
// vocabulary plus a few other unrelated domains, so this guardrail
// doesn't just happen to be blind to whichever consumer domain comes
// second. Extend this list if a real leak is ever found; do not narrow
// it to make a specific leak pass.
const BANNED_TERMS = [
  "resume",
  "resumé",
  "candidate",
  "applicant",
  "job",
  "hiring",
  "recruiter",
  "interview",
  "evidence",
  "medical",
  "diagnosis",
  "patient",
  "invoice",
  "banking",
  "loan",
  "mortgage"
];

const SCAN_ROOTS = [
  path.join(__dirname), // tools/consumer-projection/ implementation + tests
  path.join(__dirname, "..", "..", "examples", "generic-capability") // canonical fixtures
];

// This scanner's own source necessarily contains the banned words (it's
// the list itself, plus prose explaining why they're banned) — excluded
// by filename, not by directory, so everything else in
// tools/consumer-projection/ (the actual projection logic) still gets
// scanned.
const SELF_EXCLUDED_FILES = new Set(["validates-no-domain-leakage.js", "no-domain-leakage.test.js"]);

function listFiles(dir) {
  const results = [];
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (entry.name === "projected") continue; // generated output, checked at the source instead
      if (SELF_EXCLUDED_FILES.has(entry.name)) continue;
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|json|feature|md)$/.test(entry.name)) results.push(full);
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return results;
}

/**
 * Scans this project's own consumer-projection implementation and its
 * canonical (domain-neutral) fixtures for vocabulary that would indicate
 * a real external consumer's domain leaked into generic, reusable
 * tooling — the anti-leakage acceptance criterion this toolchain was
 * explicitly required to satisfy. Word-boundary matched, case-insensitive.
 */
function validateNoDomainLeakage() {
  const violations = [];
  for (const root of SCAN_ROOTS) {
    for (const file of listFiles(root)) {
      const content = fs.readFileSync(file, "utf8");
      for (const term of BANNED_TERMS) {
        const pattern = new RegExp(`\\b${term}\\b`, "i");
        if (pattern.test(content)) {
          violations.push({ file: path.relative(process.cwd(), file), term });
        }
      }
    }
  }
  return { valid: violations.length === 0, violations };
}

module.exports = { validateNoDomainLeakage, BANNED_TERMS };
