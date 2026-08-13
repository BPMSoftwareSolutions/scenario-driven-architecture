"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const REPOSITORY_ROOT = path.resolve(__dirname, "../../..");
const PACKAGE_ROOT = path.join(REPOSITORY_ROOT, "capabilities", "sda-platform", "resolve-declared-ui-presentation");
const CONTRACTS_ROOT = path.join(PACKAGE_ROOT, "contracts");
const FIXTURES_ROOT = path.join(PACKAGE_ROOT, "fixtures");

function fixture(name) {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES_ROOT, `${name}.declared-ui-authority.json`), "utf8"));
}

async function modules() {
  const resolver = await import("../../../artifacts/tools/dist/ui-presentation/application/declared-ui-presentation-resolver.js");
  const { AjvSchemaAdmission } = require("../../../artifacts/tools/dist/adapters/contracts/ajv-schema-admission.cjs");
  return { ...resolver, admission: new AjvSchemaAdmission(CONTRACTS_ROOT) };
}

test("the semantic presentation package is closed and target-neutral", async () => {
  const { admission } = await modules();
  assert.deepEqual(admission.unresolvedSchemaFiles(), []);
  assert.deepEqual(admission.listSchemaFiles(), [
    "declared-ui-authority.v1.schema.json",
    "presentation-closure-evidence.v1.schema.json",
    "resolve-declared-ui-presentation.authority.schema.json",
    "sda-ui-semantic-presentation.v1.schema.json",
    "semantic-presentation-lineage-evidence.v1.schema.json"
  ]);
  const packageText = admission.listSchemaFiles()
    .map((name) => fs.readFileSync(path.join(CONTRACTS_ROOT, name), "utf8"))
    .join("\n");
  assert.doesNotMatch(packageText, /\b(?:react|wpf|xaml|css|html|javafx|swiftui|compose|appkit|winui|avalonia|qt|fyne|grid\.column|display:flex|vstack|dockpanel|borderpane)\b/iu);
  assert.doesNotMatch(
    fs.readFileSync(path.join(REPOSITORY_ROOT, "tools", "src", "ui-presentation", "application", "declared-ui-presentation-resolver.ts"), "utf8"),
    /\b(?:react|wpf|xaml|css|html|javafx|swiftui|compose|appkit|winui|avalonia|qt|fyne)\b/iu
  );
  const eventAuthority = JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, "resolve-declared-ui-presentation.authority.json"), "utf8"));
  assert.equal(admission.validate(eventAuthority, "resolve-declared-ui-presentation.authority.schema.json").valid, true);
});

test("an empty declaration produces the canonical zero-opinion presentation", async () => {
  const { admission, resolveDeclaredUiPresentation, semanticPresentationDigest } = await modules();
  const authority = fixture("empty");
  assert.equal(admission.validate(authority, "declared-ui-authority.v1.schema.json").valid, true);
  const result = resolveDeclaredUiPresentation(authority);
  assert.equal(admission.validate(result.presentation, "sda-ui-semantic-presentation.v1.schema.json").valid, true);
  assert.equal(admission.validate(result.lineageEvidence, "semantic-presentation-lineage-evidence.v1.schema.json").valid, true);
  assert.equal(admission.validate(result.closureEvidence, "presentation-closure-evidence.v1.schema.json").valid, true);
  assert.deepEqual(result.presentation.elements, []);
  assert.deepEqual(result.presentation.relationships, []);
  assert.deepEqual(result.presentation.adaptationIntents, []);
  assert.deepEqual(result.presentation.presentationProfileRefs, []);
  assert.equal(result.presentation.canonicalDigest, semanticPresentationDigest(result.presentation));
  assert.deepEqual(result.closureEvidence.zeroOpinionCounts, {
    visibleElements: 0,
    interactions: 0,
    stylingDecisions: 0,
    implicitActions: 0,
    implicitLayouts: 0,
    defaultPresentationProfiles: 0
  });
  assert.equal(result.closureEvidence.disposition, "VALID_EMPTY_PRESENTATION");
});

test("the minimal semantic corpus resolves deterministically without a visual profile", async () => {
  const { admission, resolveDeclaredUiPresentation } = await modules();
  const authority = fixture("minimal");
  assert.equal(admission.validate(authority, "declared-ui-authority.v1.schema.json").valid, true);
  const first = resolveDeclaredUiPresentation(authority);
  const reordered = structuredClone(authority);
  reordered.elements.reverse();
  reordered.elements.forEach((element) => {
    element.informationRefs.reverse();
    element.interactionRefs.reverse();
    element.feedbackRefs.reverse();
    element.stateRefs.reverse();
    element.eventRefs.reverse();
    element.accessibilityObligations.reverse();
    element.lineage.reverse();
  });
  reordered.relationships.reverse();
  reordered.adaptationIntents.reverse();
  reordered.adaptationIntents.forEach((intent) => {
    intent.allowedChangeKinds.reverse();
    intent.invariantRefs.reverse();
  });
  const second = resolveDeclaredUiPresentation(reordered);
  assert.deepEqual(second, first);
  assert.equal(first.lineageEvidence.disposition, "ADMITTED");
  assert.equal(first.closureEvidence.disposition, "CLOSED");
  assert.deepEqual(first.presentation.presentationProfileRefs, []);
  assert.equal(first.presentation.elements.length, 3);
  assert.equal(first.closureEvidence.zeroOpinionCounts.interactions, 1);
  assert.equal(admission.validate(first.presentation, "sda-ui-semantic-presentation.v1.schema.json").valid, true);
});

test("deleting authority removes its semantic surface and lineage", async () => {
  const { admission, resolveDeclaredUiPresentation } = await modules();
  const deletion = fixture("deletion");
  assert.equal(admission.validate(deletion, "declared-ui-authority.v1.schema.json").valid, true);
  const result = resolveDeclaredUiPresentation(deletion);
  assert.deepEqual(result.presentation.elements.map((element) => element.elementId), ["information.result"]);
  assert.deepEqual(result.presentation.relationships, []);
  assert.equal(result.lineageEvidence.elementResults.some((item) => item.subjectId === "action.resolve"), false);
  assert.equal(result.lineageEvidence.elementResults.some((item) => item.subjectId === "feedback.resolution-status"), false);
  assert.equal(result.closureEvidence.disposition, "CLOSED");
});

test("observable experience and unjustified-surface mutations fail with canonical findings", async () => {
  const { admission, resolveDeclaredUiPresentation } = await modules();
  const missing = fixture("missing-presentation");
  assert.equal(admission.validate(missing, "declared-ui-authority.v1.schema.json").valid, true);
  const missingResult = resolveDeclaredUiPresentation(missing);
  assert.equal(missingResult.closureEvidence.disposition, "REJECTED");
  assert.deepEqual(missingResult.closureEvidence.findings, [{
    code: "MISSING_PRESENTATION_FOR_EXPERIENCE",
    subjectRef: "experience.requires-observable-ui"
  }]);

  const unrelatedSurface = fixture("minimal");
  unrelatedSurface.promisedExperiences[0].experienceRef = "experience.not-in-element-lineage";
  const unrelatedResult = resolveDeclaredUiPresentation(unrelatedSurface);
  assert.equal(unrelatedResult.closureEvidence.disposition, "REJECTED");
  assert.deepEqual(unrelatedResult.closureEvidence.findings, [{
    code: "MISSING_PRESENTATION_FOR_EXPERIENCE",
    subjectRef: "experience.not-in-element-lineage"
  }]);

  const unjustified = fixture("unjustified-surface");
  assert.equal(admission.validate(unjustified, "declared-ui-authority.v1.schema.json").valid, false);
  const unjustifiedResult = resolveDeclaredUiPresentation(unjustified);
  assert.equal(unjustifiedResult.lineageEvidence.disposition, "REJECTED");
  assert.deepEqual(unjustifiedResult.lineageEvidence.findings, [{
    code: "UNJUSTIFIED_PRESENTATION_ELEMENT",
    subjectRef: "region.invented-shell"
  }]);
  assert.equal(unjustifiedResult.closureEvidence.disposition, "REJECTED");
});
