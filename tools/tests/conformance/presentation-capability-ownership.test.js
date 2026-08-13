"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.resolve(__dirname, "../../..");
const PACKAGE = path.join(ROOT, "capabilities", "sda-platform", "project-presentation-capabilities");

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

test("ADR-0010 assigns presentation mechanics to projected capabilities", () => {
  assert.match(read("docs/decisions/0008-language-ecosystems-own-runtime-and-presentation-providers.md"), /Status: Superseded by ADR-0010/u);
  const decision = read("docs/decisions/0010-project-presentation-mechanics-as-capabilities.md");
  assert.match(decision, /Status: Accepted/u);
  assert.match(decision, /Language ecosystems resolve language, toolchain, packaging, and native API/u);
  assert.match(decision, /It may not author executable source or claim\s+admission/u);
});

test("the first projection batch has three fixed semantic capability identities", () => {
  const expected = [
    "project-activation-binding",
    "project-flow-composition",
    "project-semantic-element-realization"
  ];
  const features = fs.readdirSync(path.join(PACKAGE, "features")).sort();
  assert.deepEqual(features, expected.map((id) => `${id}.feature`));
  for (const capabilityId of expected) {
    const source = fs.readFileSync(path.join(PACKAGE, "features", `${capabilityId}.feature`), "utf8");
    assert.match(source, new RegExp(`@capability:${capabilityId}\\b`, "u"));
    assert.match(source, new RegExp(`@root-scenario:${capabilityId}\\b`, "u"));
    assert.doesNotMatch(source, /React|WPF|Avalonia|JavaFX|SwiftUI|Compose|AppKit|WinUI/iu);
  }
});

test("handwritten successor providers are frozen as oracles rather than relabeled projections", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PACKAGE, "legacy-oracles.v1.json"), "utf8"));
  assert.equal(manifest.disposition, "FROZEN_PENDING_PROJECTED_EQUIVALENCE");
  for (const oracle of manifest.oracles) {
    const bytes = fs.readFileSync(path.join(ROOT, oracle.path));
    assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"), oracle.sha256, oracle.path);
    assert.match(oracle.path, /^languages\//u);
  }
});

test("the first harness candidate is held without admission when testimony retention and semantics fail", () => {
  const evidence = JSON.parse(fs.readFileSync(path.join(PACKAGE, "candidate-calibration", "project-semantic-element-realization-001.held.json"), "utf8"));
  assert.equal(evidence.resolvedModel, "gemini-flash-latest");
  assert.equal(evidence.attemptCount, 1);
  assert.equal(evidence.rawResponseRetention, "MISSING");
  assert.equal(evidence.disposition, "HELD");
  assert.equal(evidence.projectionDisposition, "NOT_ATTEMPTED");
  assert.equal(evidence.promotionDisposition, "NOT_ATTEMPTED");
  assert.ok(evidence.findings.some((finding) => finding.code === "SEMANTIC_KIND_VOCABULARY_INVENTED"));
  assert.deepEqual(new Set(Object.values(evidence.candidateClaims)), new Set(["NOT_CLAIMED", false]));
});

test("retained replacement testimony is rejected when SDA authority roots are invented", () => {
  const evidence = JSON.parse(fs.readFileSync(path.join(PACKAGE, "candidate-calibration", "project-semantic-element-realization-004.rejected.json"), "utf8"));
  assert.equal(evidence.resolvedModel, "gemini-flash-latest");
  assert.equal(evidence.attemptCount, 1);
  assert.equal(evidence.rawResponseRetention, "RETAINED");
  assert.equal(evidence.completeFixedSlotEnvelope, true);
  assert.deepEqual(evidence.semanticCoverage.projectionTargets, ["node", "python", "csharp"]);
  assert.equal(evidence.curationDisposition, "REGENERATION_REQUIRED");
  assert.equal(evidence.workbenchDisposition, "NOT_DERIVED");
  assert.equal(evidence.projectionDisposition, "NOT_ATTEMPTED");
  assert.equal(evidence.promotionDisposition, "NOT_ATTEMPTED");
  assert.equal(evidence.disposition, "REJECTED");
  assert.match(evidence.requestFileHash, /^sha256:[0-9a-f]{64}$/u);
  assert.match(evidence.responseFileHash, /^sha256:[0-9a-f]{64}$/u);
  assert.match(evidence.structuredCandidateHash, /^sha256:[0-9a-f]{64}$/u);
  assert.ok(evidence.findings.some((finding) => finding.code === "CAPABILITY_AUTHORITY_ROOT_INVENTED"));
});

test("provider unavailability remains execution testimony without a candidate claim", () => {
  const evidence = JSON.parse(fs.readFileSync(path.join(PACKAGE, "candidate-calibration", "project-semantic-element-realization-005.unavailable.json"), "utf8"));
  assert.equal(evidence.attemptCount, 1);
  assert.equal(evidence.providerDisposition, "PROVIDER_UNAVAILABLE");
  assert.equal(evidence.candidateProduced, false);
  assert.equal(evidence.admissionAttempted, false);
  assert.equal(evidence.projectionAttempted, false);
  assert.equal(evidence.promotionAttempted, false);
  assert.equal(evidence.disposition, "RETAINED_EXECUTION_TESTIMONY");
});
