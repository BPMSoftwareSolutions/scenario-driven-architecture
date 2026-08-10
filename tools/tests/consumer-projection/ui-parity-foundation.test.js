"use strict";
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");

const REPO_ROOT = path.resolve(__dirname, "../../..");
const WORKSPACE_ROOT = path.join(REPO_ROOT, "examples", "generic-capability");
const { projectConsumerCapability } = require("../../../artifacts/tools/dist/interfaces/consumer-projection/project.js");
const { projectUiParity } = require("../../../artifacts/tools/dist/interfaces/ui-parity/project.js");
const { ConsumerAssuranceService } = require("../../../artifacts/tools/dist/consumer-projection/application/consumer-assurance-service.js");
const { UiParityEvaluator } = require("../../../artifacts/tools/dist/ui-parity/proof/ui-parity-evaluator.js");
const { canonicalDigest, createUiAuthorityIdentity } = require("../../../artifacts/tools/dist/ui-parity/proof/canonical-ui-authority.js");
const { AjvSchemaAdmission } = require("../../../artifacts/tools/dist/adapters/contracts/ajv-schema-admission.cjs");

function read(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(WORKSPACE_ROOT, relativePath), "utf8"));
}

function observations(step) {
  const value = { information: [], availability: [], validation: [], state: [], feedback: [], navigation: [], accessibility: [] };
  if (step.action === "observe") value[step.dimension].push({ target: step.target, value: `${step.dimension}:${step.target}` });
  return value;
}

function testimony(target, identity, vectors) {
  return {
    testimonyType: "consumer-ui-testimony.v1",
    applicationId: identity.applicationId,
    embodimentTarget: target,
    authorityDigest: identity.authorityDigest,
    vectorCorpusDigest: canonicalDigest(vectors),
    executableOrigin: "PROJECTED_ONLY",
    vectorResults: vectors.vectors.map((vector) => ({
      vectorId: vector.vectorId,
      interactionDisposition: vector.expectedDisposition,
      steps: vector.steps.map((step) => ({
        stepId: step.stepId,
        semanticAction: step.action,
        target: step.target,
        interactionDisposition: step.action === "invoke-action" && vector.expectedDisposition !== "COMPLETED"
          ? vector.expectedDisposition : "COMPLETED",
        observations: observations(step)
      }))
    }))
  };
}

function wiring(target, authority, identity) {
  const requiredInteractions = [
    ...authority.interactionAuthority.inputs.map((item) => ({ semanticKind: "input", refId: item.inputId })),
    ...authority.interactionAuthority.actions.map((item) => ({ semanticKind: "action", refId: item.actionId }))
  ];
  return {
    wiringConformanceType: "consumer-ui-wiring-conformance.v1",
    applicationId: identity.applicationId,
    embodimentTarget: target,
    authorityDigest: identity.authorityDigest,
    requiredInteractions,
    realizedInteractions: requiredInteractions.map((item) => ({
      ...item,
      nativeRole: item.semanticKind === "action" ? "button" : "textbox",
      nativeLocator: `${target}:${item.semanticKind}:${item.refId}`
    })),
    unboundRequiredInteractions: [],
    inventedInteractions: [],
    disposition: "PASS"
  };
}

test("UI parity projection freezes one authority and emits a sterile React claimant", async () => {
  await projectConsumerCapability(WORKSPACE_ROOT, { repositoryRoot: REPO_ROOT, projectionTargets: ["node", "csharp"] });
  const result = projectUiParity(WORKSPACE_ROOT);
  assert.equal(result.executableOrigin, "PROJECTED_ONLY");
  assert.deepEqual(result.targets, ["wpf", "react"]);
  const seam = fs.readFileSync(path.join(WORKSPACE_ROOT, "projected", "react", "application.generated.mjs"), "utf8");
  const conformance = read("projected/react/projection-conformance.json");
  assert.match(seam, /^\/\/ GENERATED PURE UI PROJECTION SEAM/);
  assert.equal(conformance.disposition, "PURE_PROJECTION_CONFORMS");
  assert.equal(conformance.violations.length, 0);
  const authority = read("ui.authority.json");
  const identity = read("ui.authority.identity.json");
  assert.deepEqual(createUiAuthorityIdentity("ui.authority.json", authority), identity);
});

test("cross-apply UI parity closes through Consumer Assurance and isolates dimension failures", async () => {
  const authority = read("ui.authority.json");
  const identity = read("ui.authority.identity.json");
  const vectors = read("ui.vectors.json");
  const coverage = read("ui.experience-coverage.json");
  const wpfTestimony = testimony("wpf", identity, vectors);
  const reactTestimony = testimony("react", identity, vectors);
  const wpfWiring = wiring("wpf", authority, identity);
  const reactWiring = wiring("react", authority, identity);
  const assurance = await new ConsumerAssuranceService(REPO_ROOT).proveCrossApplyUiParity(WORKSPACE_ROOT, {
    identity, vectors, coverage, wpfTestimony, reactTestimony, wpfWiring, reactWiring
  });
  assert.equal(assurance.scenarioId, "prove-cross-apply-ui-parity");
  assert.equal(assurance.closure.obligationDisposition.kind, "SATISFIED");
  assert.equal(assurance.closure.evidence.crossApplyDisposition, "CROSS_APPLY_UI_CONFORMANT");
  assert.equal(assurance.closure.evidence.experienceParity, "PASS");

  const divergent = structuredClone(reactTestimony);
  const observed = divergent.vectorResults.flatMap((vector) => vector.steps)
    .find((step) => step.observations.accessibility.length > 0);
  observed.observations.accessibility[0].value = "different-accessibility-intent";
  const evidence = new UiParityEvaluator().evaluate({
    identity, vectors, coverage, wpfTestimony, reactTestimony: divergent, wpfWiring, reactWiring
  });
  assert.equal(evidence.gates.ACCESSIBILITY_PARITY.disposition, "FAIL");
  assert.equal(evidence.gates.STATE_PARITY.disposition, "PASS");
  assert.equal(evidence.experienceParity, "FAIL");
});

test("UI parity canonical artifacts are schema-admitted", () => {
  const admission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel", "schemas"));
  const values = [
    [read("ui.authority.identity.json"), "consumer-ui-authority-identity.schema.json"],
    [read("ui.vectors.json"), "consumer-ui-vector.schema.json"],
    [read("ui.experience-coverage.json"), "consumer-ui-experience-coverage.schema.json"],
    [JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "kernel", "semantic-authority", "consumer", "sda-ui-embodiment-capabilities.semantic-authority.json"), "utf8")), "consumer-ui-embodiment-capability-catalog.schema.json"]
  ];
  for (const [value, schema] of values) {
    const result = admission.validate(value, schema);
    assert.equal(result.valid, true, `${schema}: ${JSON.stringify(result.errors)}`);
  }
});
